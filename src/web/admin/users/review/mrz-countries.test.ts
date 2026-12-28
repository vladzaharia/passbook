import { expect, it } from 'vitest';
import { matchesPassport } from './passport.ts';

// Independent input by UN M49 region, plus the passport code for Taiwan.
// https://unstats.un.org/unsd/methodology/m49/overview/
// https://www.immigration.gov.tw/media/55249/immigration-reference-guide-for-civil-carriers.pdf#page=8
const regions = {
  Africa: `
    DZA EGY LBY MAR SDN TUN ESH IOT BDI COM DJI ERI ETH ATF
    KEN MDG MWI MUS MYT MOZ REU RWA SYC SOM SSD UGA TZA ZMB
    ZWE AGO CMR CAF TCD COG COD GNQ GAB STP BWA SWZ LSO NAM
    ZAF BEN BFA CPV CIV GMB GHA GIN GNB LBR MLI MRT NER NGA
    SHN SEN SLE TGO
  `,
  Americas: `
    AIA ATG ABW BHS BRB BES VGB CYM CUB CUW DMA DOM GRD GLP
    HTI JAM MTQ MSR PRI BLM KNA LCA MAF VCT SXM TTO TCA VIR
    BLZ CRI SLV GTM HND MEX NIC PAN ARG BOL BVT BRA CHL COL
    ECU FLK GUF GUY PRY PER SGS SUR URY VEN BMU CAN GRL SPM
    USA
  `,
  Antarctica: `
    ATA
  `,
  Asia: `
    KAZ KGZ TJK TKM UZB CHN HKG MAC PRK JPN MNG KOR BRN KHM
    IDN LAO MYS MMR PHL SGP THA TLS VNM AFG BGD BTN IND IRN
    MDV NPL PAK LKA ARM AZE BHR CYP GEO IRQ ISR JOR KWT LBN
    OMN QAT SAU PSE SYR TUR ARE YEM TWN
  `,
  Europe: `
    BLR BGR CZE HUN POL MDA ROU RUS SVK UKR ALA DNK EST FRO
    FIN GGY ISL IRL IMN JEY LVA LTU NOR SJM SWE GBR ALB AND
    BIH HRV GIB GRC VAT ITA MLT MNE MKD PRT SMR SRB SVN ESP
    AUT BEL FRA DEU LIE LUX MCO NLD CHE
  `,
  Oceania: `
    AUS CXR CCK HMD NZL NFK FJI NCL PNG SLB VUT GUM KIR MHL
    FSM NRU MNP PLW UMI ASM COK PYF NIU PCN WSM TKL TON TUV
    WLF
  `,
};

it('supports each standard country and territory as issuer and as a separate nationality', () => {
  const codes = Object.values(regions).join(' ').trim().split(/\s+/);
  expect(new Set(codes).size).toBe(249);
  // Issuer and nationality are outside the ICAO check digits.
  for (const [index, issuer] of codes.entries()) {
    const nationality = codes[(index + 1) % codes.length];
    const top = `P<${issuer}SAMPLE<EXAMPLE<<TEST<PERSON<ALPHA<BETA<`;
    const bottom = `X123456785${nationality}0002299F31010121234567891234566`;
    expect(matchesPassport(top, bottom, '2000-02-29'), issuer).toBe(true);
  }
});
