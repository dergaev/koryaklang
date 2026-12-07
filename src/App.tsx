import { useEffect, useMemo, useRef, useState } from 'react'

type Route = 'home' | 'dictionary' | 'transliterator' | 'corpus'
type Mode = 'headword' | 'translation' | 'regex'
type Article = { id: number; headword: string; definition: string }

const routes: { id: Route; label: string }[] = [
  { id: 'home', label: 'главная' },
  { id: 'dictionary', label: 'словарь' },
  { id: 'transliterator', label: 'транслитератор' },
  { id: 'corpus', label: 'корпус' },
]

// Поисковая нормализация корякских заголовков. Сами словарные записи
// не меняются: преобразования используются только для поиска и сортировки.
const collator = new Intl.Collator('ru', { sensitivity: 'base' })
const apostropheVariants = /[’‘ʼʻʹ＇′´`]/g

function replaceApostropheVariants(value: string) {
  return value.replace(apostropheVariants, "'")
}

function canonicalizeApostrophes(value: string) {
  return replaceApostropheVariants(value.normalize('NFC')).toLocaleLowerCase('ru')
}

function normalizeHeadword(value: string) {
  return canonicalizeApostrophes(value)
    .replace(/ӄ/g, 'к')
    .replace(/ӈ/g, 'н')
    .replace(/нь/g, 'н')
    .replace(/[еэы]/g, 'е')
    .replace(/в'/g, 'в')
    .replace(/ль/g, 'л')
    .replace(/г'/g, 'г')
    .trim()
}

function normalizeRussian(value: string) {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim()
}

const VOWELS = /[аяэеиыуюоё]/g
const CONSONANTS = /[бвгджзйклмнпрстфхцчшщъь]/g
function stripVowels(value: string) { return value.replace(VOWELS, '') }
function soundPattern(value: string) { return value.replace(VOWELS, 'V').replace(CONSONANTS, 'C') }
function levenshteinDistance(left: string, right: string) {
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length
  if (left.length > right.length) [left, right] = [right, left]
  let previous = Array.from({ length: left.length + 1 }, (_, i) => i)
  let current = new Array<number>(left.length + 1)
  for (let row = 1; row <= right.length; row++) {
    current[0] = row
    for (let column = 1; column <= left.length; column++) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + (left[column - 1] === right[row - 1] ? 0 : 1))
    }
    ;[previous, current] = [current, previous]
  }
  return previous[left.length]
}
function makeSearchForms(value: string) { return [value] }
function minFormDistance(entry: string, query: string, prefixOnly: boolean) {
  return levenshteinDistance(prefixOnly ? entry.slice(0, query.length) : entry, query)
}

function HomePage() {
  return <>
    <section className="home-about" aria-labelledby="home-about-title">
      <figure className="home-photo">
        <img src={`${import.meta.env.BASE_URL}assets/photo_main_page.jpg`} alt="" />
        <h1 id="home-about-title">О проекте</h1>
        <figcaption>(с) В. И. Иохельсон</figcaption>
      </figure>
      <div className="intro">
        <p className="lead">KoryakLang — цифровой ресурс для изучения, сохранения и исследования корякского языка.</p>
        <p>Мы собираем словарные материалы, тексты на корякском языке и создаём инструменты для работы с ним. Проект создают студенты Школы Лингвистики НИУ ВШЭ и сотрудники Арктической лаборатории.</p>
      </div>
    </section>
    <section className="section-block" aria-labelledby="directions-title">
      <header className="section-heading"><h2 id="directions-title">Начните исследование</h2></header>
      <div className="feature-grid">
        <a className="feature-card accent-card" href="#dictionary">
          <h3>Словарь</h3><p>Поиск по корякским заголовкам и русским переводам.</p>
          <span className="card-action">Открыть словарь →</span>
        </a>
        <a className="feature-card" href="#transliterator">
          <h3>Транслитератор</h3><p>Инструмент для работы с разными системами записи корякского языка.</p>
          <span className="card-action">Открыть →</span>
