import { afterEach, describe, expect, it } from 'vitest';
import { inertExcept } from './inert-outside.ts';

const html = `
  <header id="bar"><button id="tours">Tours</button><button id="acct">Account</button></header>
  <main id="main"><aside id="side"><a id="link">Passes</a></aside><section id="page">x</section></main>
  <div id="card">card</div>`;

const $ = (id: string) => document.getElementById(id) as HTMLElement;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('inertExcept', () => {
  it('leaves kept elements and their ancestors live and every other branch inert', () => {
    document.body.innerHTML = html;
    const restore = inertExcept([$('link'), $('card')]);
    expect($('link').inert).toBeFalsy();
    expect($('side').inert).toBeFalsy();
    expect($('main').inert).toBeFalsy();
    expect($('card').inert).toBeFalsy();
    expect($('page').inert).toBe(true);
    expect($('bar').inert).toBe(true);
    restore();
    for (const id of ['page', 'bar', 'side', 'main']) expect($(id).inert).toBeFalsy();
  });

  it('keeps an element live when another kept element is its sibling branch', () => {
    document.body.innerHTML = html;
    const restore = inertExcept([$('tours'), $('link')]);
    expect($('tours').inert).toBeFalsy();
    expect($('acct').inert).toBe(true);
    expect($('bar').inert).toBeFalsy();
    expect($('card').inert).toBe(true);
    restore();
  });

  it('restores nested calls in reverse without clearing the outer one', () => {
    document.body.innerHTML = html;
    const outer = inertExcept([$('card')]);
    const inner = inertExcept([$('link')]);
    expect($('card').inert).toBe(true);
    inner();
    expect($('bar').inert).toBe(true);
    expect($('card').inert).toBeFalsy();
    outer();
    expect($('bar').inert).toBeFalsy();
  });

  it('leaves an element that was already inert inert', () => {
    document.body.innerHTML = html;
    $('page').inert = true;
    inertExcept([$('card')])();
    expect($('page').inert).toBe(true);
  });
});
