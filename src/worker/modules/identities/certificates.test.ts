import * as asn1 from 'asn1js';
import * as pki from 'pkijs';
import { describe, expect, it } from 'vitest';
import { engine, pemFromDer, validateIdentityMaterial } from './cert.ts';
import { createFakeWwdr, issueFromCsr, passTypeExtension } from './cert-fixtures.ts';
import { buildIdentityMaterial } from './certificates.ts';
import { generateCsr } from './csr.ts';

const NOW = Date.UTC(2026, 10, 20);
const PTI = 'pass.mobile.passbook.acme';
const TEAM = '48H7CLBV8Y';

async function setup(
  subject = { passTypeIdentifier: PTI, teamIdentifier: TEAM },
  days = 365,
  withoutPassTypeExtension = false,
) {
  const ca = await createFakeWwdr(NOW);
  const csr = await generateCsr(PTI);
  const certificateDer = await issueFromCsr(csr.csrDer, ca, subject, {
    now: NOW,
    days,
    withoutPassTypeExtension,
  });
  return {
    csr,
    ca,
    input: {
      certificateDer,
      privateKeyPem: csr.privateKeyPem,
      passTypeIdentifier: PTI,
      teamIdentifier: TEAM,
      intermediatePem: ca.pem,
      now: NOW,
    },
  };
}

describe('buildIdentityMaterial', () => {
  it('accepts a certificate issued for the CSR and reports its details', async () => {
    const { input } = await setup();
    const out = await buildIdentityMaterial(input);
    expect(out.details.passTypeIdentifier).toBe(PTI);
    expect(out.details.teamIdentifier).toBe(TEAM);
    expect(out.certificatePem).toContain('BEGIN CERTIFICATE');
    expect(out.details.notAfter).toBeGreaterThan(NOW);
  });

  it('refuses another pass type ID', async () => {
    const { input } = await setup({
      passTypeIdentifier: 'pass.mobile.passbook.other',
      teamIdentifier: TEAM,
    });
    await expect(buildIdentityMaterial(input)).rejects.toMatchObject({ code: 'CERT_PTI_MISMATCH' });
  });

  it('refuses another team', async () => {
    const { input } = await setup({ passTypeIdentifier: PTI, teamIdentifier: 'OTHERTEAM1' });
    await expect(buildIdentityMaterial(input)).rejects.toMatchObject({
      code: 'CERT_TEAM_MISMATCH',
    });
  });

  it('refuses a certificate for a different key', async () => {
    const { input } = await setup();
    const other = await generateCsr(PTI);
    await expect(
      buildIdentityMaterial({ ...input, privateKeyPem: other.privateKeyPem }),
    ).rejects.toMatchObject({ code: 'KEY_MISMATCH' });
  });

  it('refuses a chain that does not end at the WWDR intermediate', async () => {
    const { input } = await setup();
    const stranger = await createFakeWwdr(NOW);
    await expect(
      buildIdentityMaterial({ ...input, intermediatePem: stranger.pem }),
    ).rejects.toMatchObject({ code: 'CERT_CHAIN_INVALID' });
  });

  it('refuses the real WWDR G4 for a fake chain (production validation is intact)', async () => {
    const { input } = await setup();
    await expect(
      buildIdentityMaterial({ ...input, intermediatePem: undefined }),
    ).rejects.toMatchObject({ code: 'CERT_CHAIN_INVALID' });
  });

  it('refuses an expired certificate', async () => {
    const { input } = await setup();
    await expect(
      buildIdentityMaterial({ ...input, now: NOW + 400 * 86400_000 }),
    ).rejects.toMatchObject({ code: 'CERT_EXPIRED' });
  });

  it('refuses a certificate without the Pass Type ID extension', async () => {
    const { input } = await setup(undefined, 365, true);
    await expect(buildIdentityMaterial(input)).rejects.toMatchObject({
      code: 'CERT_NOT_PASS_TYPE',
    });
  });

  it('refuses an RSA key under 2048 bits', async () => {
    const ca = await createFakeWwdr(NOW);
    const rsa = {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    };
    const keys = (await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])) as CryptoKeyPair;
    const cert = new pki.Certificate();
    cert.version = 2;
    cert.serialNumber = new asn1.Integer({ value: 3 });
    cert.subject = new pki.RelativeDistinguishedNames({
      typesAndValues: [
        ['0.9.2342.19200300.100.1.1', PTI],
        ['2.5.4.11', TEAM],
      ].map(
        ([type, value]) =>
          new pki.AttributeTypeAndValue({
            type: type as string,
            value: new asn1.Utf8String({ value: value as string }),
          }),
      ),
    });
    cert.issuer = ca.certificate.subject;
    cert.notBefore.value = new Date(NOW - 3600_000);
    cert.notAfter.value = new Date(NOW + 86400_000);
    cert.extensions = [passTypeExtension()];
    await cert.subjectPublicKeyInfo.importKey(keys.publicKey, engine);
    await cert.sign(ca.key, 'SHA-256', engine);
    const pkcs8 = (await crypto.subtle.exportKey('pkcs8', keys.privateKey)) as ArrayBuffer;
    await expect(
      validateIdentityMaterial({
        certificatePem: pemFromDer('CERTIFICATE', cert.toSchema(true).toBER(false)),
        privateKeyPem: pemFromDer('PRIVATE KEY', pkcs8),
        intermediatePem: ca.pem,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'CERT_INVALID' });
  });
});
