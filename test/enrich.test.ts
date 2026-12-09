import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bnfUrl, isbn10, parseBnf, parseOpenLibrary } from '../src/enrich.ts'

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8')

test('ISBN-10 déduit de l’ISBN-13', () => {
  assert.equal(isbn10('9782070368228'), '207036822X')
  assert.equal(isbn10('9782226257017'), '2226257012')
  assert.equal(isbn10('9791032900000'), null)
  assert.ok(decodeURIComponent(bnfUrl('9782070368228')).includes('"207036822X"'))
})

test('BnF : thèmes Rameau et genre déduit de la classe Dewey (Sapiens)', () => {
  assert.deepEqual(parseBnf(fixture('bnf-sapiens.xml')), {
    genre: 'Histoire et géographie',
    themes: ['Histoire universelle', 'Civilisation -- Histoire'],
  })
})

test('BnF : la forme de l’œuvre prime (1984 : Romans)', () => {
  assert.equal(parseBnf(fixture('bnf-1984.xml')).genre, 'Romans')
})

test('BnF : aucune notice, rien', () => {
  assert.deepEqual(parseBnf('<x><numberOfRecords>0</numberOfRecords></x>'), {})
})

test('Open Library : sujets nettoyés', () => {
  const ol = parseOpenLibrary(JSON.parse(fixture('ol-1984.json')), '9782070368228')
  assert.ok(ol.themes && ol.themes.length > 0 && ol.themes.length <= 8)
  assert.deepEqual(parseOpenLibrary({}, '9782070368228'), {})
})
