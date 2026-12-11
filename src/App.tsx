import { useEffect, useMemo, useRef, useState } from 'react'
import { transliterateCyrillicToLatin, transliterateLatinToCyrillic } from './transliteration'

type Route = 'home' | 'dictionary' | 'transliterator' | 'corpus'
type Mode = 'headword' | 'translation' | 'regex'
type Article = { id: number; headword: string; definition: string; definition_en?: string }
type Language = 'ru' | 'en'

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

// Нормализация латинского запроса повторяет уже существующие поисковые
// сближения кириллических вариантов: q/k, ŋ/ɲ/n, ə/e, h/ɣ, w/v, ʎ/l.
function transliterateHeadword(value: string) {
  return transliterateCyrillicToLatin(value).toLocaleLowerCase('ru')
}

function normalizeLatinHeadword(value: string) {
  return replaceApostropheVariants(value.normalize('NFD').replace(/\u0301/g, '').normalize('NFC'))
    .toLocaleLowerCase('ru')
    .replace(/·/g, '')
    .replace(/v'/g, 'w')
    .replace(/g'/g, 'h')
    .replace(/j(?=[aeou])/g, '')
    .replace(/ʲ/g, '')
    .replace(/je/g, 'e')
    .replace(/[q]/g, 'k')
    .replace(/[ŋɲ]/g, 'n')
    .replace(/[ə]/g, 'e')
    .replace(/[ʎ]/g, 'l')
    .replace(/[hw]/g, character => character === 'h' ? 'ɣ' : 'v')
    .trim()
}

function containsLatinLetters(value: string) {
  return /[a-zɣŋɲʎəʔʹʼžščɕʲ]/iu.test(value)
}

function normalizeRussian(value: string) {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim()
}

// Основной текст и скобочные пояснения нормализуются отдельно:
// пояснения участвуют в поиске, но обычно имеют меньший приоритет.
function normalizeTranslation(value: string) {
  return normalizeRussian(value
    .replace(/(?:^|\s)\d+[.)]\s*/g, ' ')
    .replace(/[—–-]/g, ' '))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitTranslationParts(value: string) {
  const parenthetical: string[] = []
  const main = value.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, match => {
    parenthetical.push(match.slice(1, -1))
    return ' '
  })
  return {
    main: normalizeTranslation(main),
    parenthetical: normalizeTranslation(parenthetical.join(' ')),
  }
}

function scoreTranslation(entry: string, queryWords: string[]) {
  const words = entry.split(/\s+/).filter(Boolean)
  const bestMatches = queryWords.map(queryWord => {
    let best = { prefixPenalty: 1, distance: Number.POSITIVE_INFINITY, lengthDifference: Number.POSITIVE_INFINITY, position: Number.POSITIVE_INFINITY }
    words.forEach((word, position) => {
      const candidate = {
        prefixPenalty: word.startsWith(queryWord) ? 0 : 1,
        distance: levenshteinDistance(queryWord, word),
        lengthDifference: Math.abs(queryWord.length - word.length),
        position,
      }
      if (candidate.prefixPenalty < best.prefixPenalty ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance < best.distance) ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance === best.distance && candidate.lengthDifference < best.lengthDifference) ||
        (candidate.prefixPenalty === best.prefixPenalty && candidate.distance === best.distance && candidate.lengthDifference === best.lengthDifference && candidate.position < best.position)) {
        best = candidate
      }
    })
    return best
  })
  const maxAllowedDistance = queryWords.map(word => word.length <= 4 ? 2 : Math.max(2, Math.floor(word.length * 0.3)))
  if (bestMatches.some((match, index) => match.distance > maxAllowedDistance[index])) return null
  return [
    bestMatches.reduce((sum, match) => sum + match.prefixPenalty, 0),
    bestMatches.reduce((sum, match) => sum + match.distance, 0),
    Math.max(...bestMatches.map(match => match.distance)),
    bestMatches.reduce((sum, match) => sum + match.position, 0),
    bestMatches.reduce((sum, match) => sum + match.lengthDifference, 0),
  ]
}

function compareTranslationScores(left: number[], right: number[]) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return left.length - right.length
}

const VOWELS = /[аяэеиыуюоё]/g
const CONSONANTS = /[бвгджзйклмнпрстфхцчшщъь]/g
const LATIN_VOWELS = /[aeiouə]/g
const LATIN_CONSONANTS = /[bcdfghjklmnpqrstvwxzɣŋɲʎʔʹʼžščɕʲ]/gu
function stripVowels(value: string) { return value.replace(VOWELS, '') }
function soundPattern(value: string) { return value.replace(VOWELS, 'V').replace(CONSONANTS, 'C') }
function stripLatinVowels(value: string) { return value.replace(LATIN_VOWELS, '') }
function latinSoundPattern(value: string) { return value.replace(LATIN_VOWELS, 'V').replace(LATIN_CONSONANTS, 'C') }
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

function HomePage({ lang }: { lang: Language }) {
  return <>
    <section className="home-about" aria-labelledby="home-about-title">
      <figure className="home-photo">
        <img src={`${import.meta.env.BASE_URL}assets/photo_main_page.jpg`} alt="" />
        <h1 id="home-about-title">{lang === 'ru' ? 'О проекте' : 'About the project'}</h1>
        <figcaption>(с) В. И. Иохельсон</figcaption>
      </figure>
      <div className="intro">
        <p className="lead">{lang === 'ru' ? 'KoryakLang — цифровой ресурс для изучения, сохранения и исследования корякского языка.' : 'KoryakLang is a digital resource for learning, preserving, and researching the Koryak language.'}</p>
        <p>{lang === 'ru' ? 'Мы собираем словарные материалы, тексты на корякском языке и создаём инструменты для работы с ним. Проект создают студенты Школы Лингвистики НИУ ВШЭ и сотрудники Арктической лаборатории.' : 'We collect dictionary materials and Koryak texts, and develop tools for working with them. The project is created by students of the HSE University School of Linguistics and members of the Arctic Laboratory.'}</p>
      </div>
    </section>
    <section className="section-block" aria-labelledby="directions-title">
      <header className="section-heading"><h2 id="directions-title">{lang === 'ru' ? 'Начните исследование' : 'Explore the project'}</h2></header>
      <div className="feature-grid">
        <a className="feature-card accent-card" href="#dictionary">
          <h3>{lang === 'ru' ? 'Словарь' : 'Dictionary'}</h3><p>{lang === 'ru' ? 'Поиск по корякским заголовкам и русским переводам.' : 'Search Koryak headwords and English definitions.'}</p>
          <span className="card-action">{lang === 'ru' ? 'Открыть словарь →' : 'Open dictionary →'}</span>
        </a>
        <a className="feature-card accent-card" href="#transliterator">
          <h3>{lang === 'ru' ? 'Транслитератор' : 'Transliterator'}</h3><p>{lang === 'ru' ? 'Инструмент для работы с разными системами записи корякского языка.' : 'A tool for converting between Koryak writing systems.'}</p>
          <span className="card-action">{lang === 'ru' ? 'Открыть →' : 'Open →'}</span>
        </a>
        <a className="feature-card" href="#corpus">
          <h3>{lang === 'ru' ? 'Корпус' : 'Corpus'}</h3><p>{lang === 'ru' ? 'Тексты на корякском языке и поиск по материалам.' : 'Koryak texts and search across the materials.'}</p>
          <span className="card-action">{lang === 'ru' ? 'Открыть →' : 'Open →'}</span>
        </a>
      </div>
    </section>
  </>
}

function EmptyPage({ lang }: { lang: Language }) {
  return <section className="placeholder">
    <img src={`${import.meta.env.BASE_URL}assets/raven.png`} alt="" />
    <p className="raven-caption">{lang === 'ru' ? 'кар-кар' : 'caw-caw'}</p>
    <h1>{lang === 'ru' ? 'Кажется, тут пока ничего нет' : 'There is nothing here yet'}</h1>
    <a className="text-link" href="#home">{lang === 'ru' ? 'На главную' : 'Back to home'}</a>
  </section>
}

function DictionaryPage({ lang }: { lang: Language }) {
  const [articles, setArticles] = useState<Article[]>([])
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>('headword')
  const [loadError, setLoadError] = useState('')
  const [englishTranslations, setEnglishTranslations] = useState<Record<string, string>>({})
  const [searchPage, setSearchPage] = useState(0)
  const [browseStart, setBrowseStart] = useState<number | null>(null)
  const [browseTargetId, setBrowseTargetId] = useState<number | null>(null)
  const [browseSelectedId, setBrowseSelectedId] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const searchPageSize = 60
  const browsePageSize = 200

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}assets/koryak-dictionary.json`)
      .then(response => { if (!response.ok) throw new Error('load'); return response.json() })
      .then((data: Article[]) => setArticles(Array.isArray(data) ? data : []))
      .catch(() => setLoadError('load'))
    fetch(`${import.meta.env.BASE_URL}assets/koryak-dictionary-en.json`)
      .then(response => { if (!response.ok) throw new Error('translations'); return response.json() })
      .then((data: Record<string, string>) => setEnglishTranslations(data && typeof data === 'object' ? data : {}))
      .catch(() => setEnglishTranslations({}))
  }, [])

  useEffect(() => { setSearchPage(0) }, [query, mode])

  const prepared = useMemo(() => articles.map(article => {
    const normalized = normalizeHeadword(article.headword ?? '')
    const latin = transliterateHeadword(article.headword ?? '')
    const normalizedLatin = normalizeLatinHeadword(latin)
    return {
      article,
      normalized,
      consonants: stripVowels(normalized),
      pattern: soundPattern(normalized),
      latin,
      normalizedLatin,
      latinConsonants: stripLatinVowels(normalizedLatin),
      latinPattern: latinSoundPattern(normalizedLatin),
      translation: splitTranslationParts(lang === 'en' ? (englishTranslations[String(article.id)] ?? '') : (article.definition ?? '')),
    }
  }), [articles, englishTranslations, lang])

  const search = useMemo(() => {
    const raw = query.trim()
    if (!raw) return { items: [] as Article[], total: 0, error: '' }

    if (mode === 'translation') {
      const needle = normalizeTranslation(raw)
      const queryWords = needle.split(/\s+/).filter(Boolean)
      if (!queryWords.length) return { items: [] as Article[], total: 0, error: '' }
      const matches = prepared.flatMap(entry => {
        const mainScore = scoreTranslation(entry.translation.main, queryWords)
        const parentheticalScore = scoreTranslation(entry.translation.parenthetical, queryWords)
        if (mainScore === null && parentheticalScore === null) return []

        // Сравниваем качество совпадения прежде, чем учитывать его источник:
        // сильное совпадение в скобках может обойти слабое совпадение в основном тексте.
        // При одинаковом качестве основной текст получает преимущество.
        const useParenthetical = mainScore === null || (parentheticalScore !== null &&
          compareTranslationScores(parentheticalScore, mainScore) < 0)
        const score = useParenthetical ? parentheticalScore! : mainScore!
        return [{ entry, score, sourcePenalty: useParenthetical ? 1 : 0 }]
      })
      matches.sort((a, b) => {
        const scoreDifference = compareTranslationScores(a.score, b.score)
        if (scoreDifference !== 0) return scoreDifference
        if (a.sourcePenalty !== b.sourcePenalty) return a.sourcePenalty - b.sourcePenalty
        return collator.compare(a.entry.article.headword, b.entry.article.headword)
      })
      return { items: matches.map(item => item.entry.article), total: matches.length, error: '' }
    }

    if (mode === 'regex') {
      let expression: RegExp
      try { expression = new RegExp(replaceApostropheVariants(raw), 'u') }
      catch { return { items: [] as Article[], total: 0, error: lang === 'ru' ? 'Некорректное регулярное выражение.' : 'Invalid regular expression.' } }
      const matches = articles.filter(article => {
        expression.lastIndex = 0
        const matchesCyrillic = expression.test(replaceApostropheVariants(article.headword))
        expression.lastIndex = 0
        return matchesCyrillic || expression.test(transliterateHeadword(article.headword))
      })
      matches.sort((a, b) => collator.compare(a.headword, b.headword))
      return { items: matches, total: matches.length, error: '' }
    }

    const latinQuery = containsLatinLetters(raw)
    const needle = latinQuery ? normalizeLatinHeadword(raw) : normalizeHeadword(raw)
    const queryConsonants = latinQuery ? stripLatinVowels(needle) : stripVowels(needle)
    const queryPattern = latinQuery ? latinSoundPattern(needle) : soundPattern(needle)
    const candidates = prepared.filter(entry => {
      const candidate = latinQuery ? entry.normalizedLatin : entry.normalized
      const consonants = latinQuery ? entry.latinConsonants : entry.consonants
      return queryConsonants
        ? consonants.includes(queryConsonants)
        : candidate.includes(needle)
    })
    const ranked = candidates.map(entry => {
      const candidate = latinQuery ? entry.normalizedLatin : entry.normalized
      const consonants = latinQuery ? entry.latinConsonants : entry.consonants
      const pattern = latinQuery ? entry.latinPattern : entry.pattern
      return { entry, score: [
        candidate === needle ? 0 : 1,
        candidate.startsWith(needle) ? 0 : 1,
        consonants.startsWith(queryConsonants) ? 0 : 1,
        pattern.startsWith(queryPattern) ? 0 : 1,
        minFormDistance(candidate, needle, true),
        minFormDistance(candidate, needle, false),
        Math.abs(candidate.length - needle.length),
        candidate.length,
      ] }
    })
    ranked.sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) if (a.score[i] !== b.score[i]) return a.score[i] - b.score[i]
      return collator.compare(a.entry.article.headword, b.entry.article.headword)
    })
    return { items: ranked.map(item => item.entry.article), total: ranked.length, error: '' }
  }, [mode, prepared, query, articles])

  const alphabetical = useMemo(() => [...articles].sort((a, b) =>
    collator.compare(a.headword, b.headword) || a.id - b.id
  ), [articles])

  const openAround = (article: Article) => {
    const index = alphabetical.findIndex(item => item.id === article.id)
    setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, index - Math.floor(browsePageSize / 2))))
    setBrowseTargetId(article.id)
    setBrowseSelectedId(article.id)
  }

  // [ref]...[/ref] в словарных определениях обозначает отсылку к другой статье.
  const findReferenceTarget = (word: string) => {
    const clean = (value: string) => normalizeHeadword(value).replace(/[^\p{L}\p{N}']/gu, '')
    const reference = clean(word)
    return articles.find(item => clean(item.headword) === reference)
      ?? articles.find(item => clean(item.headword).endsWith(reference))
  }

  const renderDefinition = (definition: string) =>
    replaceApostropheVariants(definition)
      .replace(/\s+([,;)!])/g, '$1')
      .split(/(\[ref\][\s\S]*?\[\/ref\])/gi)
      .map((part, index) => {
        const match = part.match(/^\[ref\]([\s\S]*?)\[\/ref\]$/i)
        if (!match) return part
        const word = match[1]
        const target = findReferenceTarget(word.trim())
        return target
          ? <button key={index} type="button" className="dictionary-ref-link" onClick={() => openAround(target)}>{word}</button>
          : <span key={index}>{word}</span>
      })

  const addLetter = (letter: string) => {
    const input = inputRef.current
    if (!input) return
    const start = input.selectionStart ?? query.length
    const end = input.selectionEnd ?? query.length
    setQuery(query.slice(0, start) + letter + query.slice(end))
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + letter.length, start + letter.length) })
  }

  const browsing = browseStart !== null
  const pageItems = browsing
    ? alphabetical.slice(browseStart, browseStart + browsePageSize)
    : search.items.slice(searchPage * searchPageSize, (searchPage + 1) * searchPageSize)
  const pageCount = browsing
    ? Math.ceil(alphabetical.length / browsePageSize)
    : Math.ceil(search.total / searchPageSize)
  const currentPage = browsing ? Math.floor((browseStart ?? 0) / browsePageSize) : searchPage
  useEffect(() => {
    if (!browsing || browseTargetId === null) return
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`dictionary-entry-${browseTargetId}`)
      if (target) {
        const top = target.getBoundingClientRect().top + window.scrollY
          - (window.innerHeight - target.offsetHeight) / 2
        window.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
      }
      setBrowseTargetId(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [browsing, browseStart, browseTargetId, pageItems.length])

  // При возврате из полного словаря показываем верх страницы с поиском.
  useEffect(() => {
    if (!browsing) window.scrollTo({ top: 0, behavior: 'auto' })
  }, [browsing])

  const changePage = (direction: -1 | 1) => {
    if (browsing) { setBrowseStart(Math.max(0, Math.min(alphabetical.length - browsePageSize, (browseStart ?? 0) + direction * browsePageSize))); setBrowseTargetId(null); setBrowseSelectedId(null) }
    else setSearchPage(page => Math.max(0, Math.min(pageCount - 1, page + direction)))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return <section className={`tool-page dictionary-page ${browsing ? 'dictionary-browsing' : ''}`}>
    {!browsing && <>
    <header className="page-heading">
      <h1>{lang === 'ru' ? 'Словарь' : 'Dictionary'}</h1>
      <p>{lang === 'ru' ? 'Ищите по корякскому заголовку кириллицей или латиницей либо по русскому переводу. Поиск учитывает близкие по звучанию варианты. Источник: Т. А. Молл, Корякско-русский словарь, 1960.' : 'Search by Koryak headwords in Cyrillic or Latin script, or by English definitions. Search accounts for phonetic and spelling variants. Source: T. A. Moll, Koryak–Russian Dictionary, 1960.'}</p>
      {lang === 'en' && <p className="translation-notice">English definitions are machine-translated from Russian and have not yet been reviewed. They may contain errors.</p>}
    </header>
    <form className="search-panel" role="search" onSubmit={event => event.preventDefault()}>
      <label htmlFor="dictionary-search">{lang === 'ru' ? 'Поисковый запрос' : 'Search query'}</label>
      <div className="search-row">
        <input ref={inputRef} id="dictionary-search" type="search" value={query}
          onChange={event => { setQuery(event.target.value); setBrowseStart(null); setBrowseTargetId(null) }} placeholder={lang === 'ru' ? 'Введите запрос' : 'Enter a query'} autoComplete="off" />
        <button className="button primary-button" type="submit">{lang === 'ru' ? 'Найти' : 'Search'}</button>
      </div>
      <div className="keyboard" aria-label={lang === 'ru' ? 'Специальные символы' : 'Special characters'}>
        <span>{lang === 'ru' ? 'Спецсимволы' : 'Special characters'}</span>
        {['ӄ', 'ӈ', "'"].map(letter => <button key={letter} type="button" onClick={() => addLetter(letter)}>{letter}</button>)}
      </div>
      <fieldset className="mode-switcher">
        <legend>{lang === 'ru' ? 'Режим поиска' : 'Search mode'}</legend>
        {([['headword', lang === 'ru' ? 'По заголовку' : 'By headword'], ['translation', lang === 'ru' ? 'По переводу' : 'By definition'], ['regex', lang === 'ru' ? 'Регулярное выражение' : 'Regular expression']] as [Mode, string][]).map(([value, label]) => <label key={value}>
          <input type="radio" name="search-mode" checked={mode === value} onChange={() => { setMode(value); setBrowseStart(null); setBrowseTargetId(null) }} /><span>{label}</span>
        </label>)}
      </fieldset>
      <p className="hint">{mode === 'headword'
        ? (lang === 'ru' ? 'Введите заголовок кириллицей или латиницей; поиск учитывает фонетические и графические варианты.' : 'Enter a headword in Cyrillic or Latin script. Phonetic and spelling variants are taken into account.')
        : mode === 'translation'
          ? (lang === 'ru' ? 'Поиск учитывает близость написания слов' : 'Search matches words with similar spelling')
          : (lang === 'ru' ? 'Регулярное выражение ищет точное совпадение' : 'Regular expressions search for exact matches')}</p>
    </form>
    <div className="results-heading" aria-live="polite">
      <p>{(loadError ? (lang === 'ru' ? 'Не удалось загрузить словарные данные.' : 'Could not load dictionary data.') : search.error) || (!articles.length ? (lang === 'ru' ? 'Загружаем словарь…' : 'Loading dictionary…') : query
        ? search.total ? (lang === 'ru' ? `Найдено: ${search.total} · показано ${pageItems.length}` : `Found: ${search.total} · showing ${pageItems.length}`) : (lang === 'ru' ? 'Ничего не найдено' : 'No results found')
        : (lang === 'ru' ? 'Введите запрос, чтобы начать поиск' : 'Enter a query to search'))}</p>
    </div>
    </>}
    {browsing && <button className="icon-button dictionary-back-button" type="button" onClick={() => { setBrowseStart(null); setBrowseTargetId(null); setBrowseSelectedId(null) }} aria-label={lang === 'ru' ? 'Назад к поиску' : 'Back to search'} title={lang === 'ru' ? 'Назад к поиску' : 'Back to search'}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      <span>{lang === 'ru' ? 'назад' : 'back'}</span>
    </button>}
    <div className="dictionary-results">
      {pageItems.map(article => <article className={`dictionary-entry${browsing && browseSelectedId === article.id ? ' is-selected' : ''}`} id={`dictionary-entry-${article.id}`} key={article.id}>
        <div className="dictionary-headword">
          <h2>{browsing
            ? replaceApostropheVariants(article.headword)
            : <button className="headword-link" type="button" onClick={() => openAround(article)}>{replaceApostropheVariants(article.headword)}</button>}</h2>
          <p className="headword-transliteration" lang="und" aria-label={`${lang === 'ru' ? 'Латинская транслитерация' : 'Latin transliteration'}: ${transliterateHeadword(article.headword)}`}>
            {transliterateHeadword(article.headword)}
          </p>
        </div>
        <p>{lang === 'en' && !englishTranslations[String(article.id)] ? 'English translation is not available yet.' : renderDefinition(lang === 'en' ? englishTranslations[String(article.id)] : (article.definition ?? ''))}</p>
      </article>)}
    </div>
    {pageCount > 1 && <nav className="pagination" aria-label={lang === 'ru' ? 'Страницы словаря' : 'Dictionary pages'}>
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(-1)} disabled={currentPage === 0} aria-label={lang === 'ru' ? 'Предыдущая страница' : 'Previous page'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <span>{currentPage + 1} / {pageCount}</span>
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(1)} disabled={currentPage >= pageCount - 1} aria-label={lang === 'ru' ? 'Следующая страница' : 'Next page'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
    </nav>}
  </section>
}



function TransliteratorPage({ lang }: { lang: Language }) {
  const [cyrillic, setCyrillic] = useState('')
  const [latin, setLatin] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  const updateCyrillic = (value: string) => {
    setCyrillic(value)
    setLatin(transliterateCyrillicToLatin(value))
    setCopyStatus('')
  }
  const updateLatin = (value: string) => {
    setLatin(value)
    setCyrillic(transliterateLatinToCyrillic(value))
    setCopyStatus('')
  }
  const clearFields = () => {
    setCyrillic('')
    setLatin('')
    setCopyStatus('')
  }
  const copyText = async (value: string, label: string) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopyStatus(`${label}: скопировано`)
    } catch {
      setCopyStatus('Не удалось скопировать. Выделите текст и скопируйте его вручную.')
    }
  }

  return <section className="tool-page transliterator-page">
    <header className="page-heading">
      <h1>{lang === 'ru' ? 'Транслитератор' : 'Transliterator'}</h1>
      <p>{lang === 'ru' ? 'Преобразование корякского текста между кириллической орфографией и рабочей латиницей. Введите или вставьте текст в любое из двух полей — второе обновится автоматически.' : 'Convert Koryak text between Cyrillic orthography and working Latin. Type or paste text into either field; the other field updates automatically.'}</p>
    </header>

    <div className="transliterator-controls">
      <div>
        <p className="transliterator-kicker">{lang === 'ru' ? 'Двустороннее преобразование' : 'Bidirectional conversion'}</p>
        <p>{lang === 'ru' ? 'Можно редактировать оба поля: направление определяется по тому, в каком поле вы вводите текст.' : 'Both fields are editable. The conversion direction is determined by the field you type in.'}</p>
      </div>
      <button className="button clear-button" type="button" onClick={clearFields} disabled={!cyrillic && !latin}>{lang === 'ru' ? 'Очистить поля' : 'Clear fields'}</button>
    </div>

    <div className="transliterator-grid">
      <section className="text-panel" aria-labelledby="cyrillic-panel-title">
        <div className="panel-heading">
          <label id="cyrillic-panel-title" htmlFor="transliterator-cyrillic">{lang === 'ru' ? 'Кириллица' : 'Cyrillic'}</label>
          <button type="button" onClick={() => copyText(cyrillic, lang === 'ru' ? 'Кириллица' : 'Cyrillic')} disabled={!cyrillic}>{lang === 'ru' ? 'Копировать' : 'Copy'}</button>
        </div>
        <textarea id="transliterator-cyrillic" value={cyrillic} onChange={event => updateCyrillic(event.target.value)} placeholder={lang === 'ru' ? 'Введите или вставьте корякский текст кириллицей…' : 'Type or paste Koryak text in Cyrillic…'} spellCheck={false} />
        <span className="character-count">{cyrillic.length} {lang === 'ru' ? 'знаков' : 'characters'}</span>
      </section>
      <section className="text-panel output-panel" aria-labelledby="latin-panel-title">
        <div className="panel-heading">
          <label id="latin-panel-title" htmlFor="transliterator-latin">{lang === 'ru' ? 'Рабочая латиница' : 'Working Latin'}</label>
          <button type="button" onClick={() => copyText(latin, lang === 'ru' ? 'Латиница' : 'Latin')} disabled={!latin}>{lang === 'ru' ? 'Копировать' : 'Copy'}</button>
        </div>
        <textarea id="transliterator-latin" value={latin} onChange={event => updateLatin(event.target.value)} placeholder={lang === 'ru' ? 'Введите или вставьте корякский текст рабочей латиницей…' : 'Type or paste Koryak text in working Latin…'} spellCheck={false} />
        <span className="character-count">{latin.length} {lang === 'ru' ? 'знаков' : 'characters'}</span>
      </section>
    </div>
    <p className="transliterator-status" role="status" aria-live="polite">{copyStatus || (lang === 'ru' ? 'Преобразование выполняется автоматически при вводе.' : 'Conversion happens automatically as you type.')}</p>

    <section className="alphabet-section" aria-labelledby="alphabet-title">
      <header className="alphabet-heading">
        <div>
          <h2 id="alphabet-title">{lang === 'ru' ? 'О графике' : 'Writing systems'}</h2>
        </div>
      </header>

      <div className="inventory-section">
        <h3>{lang === 'ru' ? 'Согласные' : 'Consonants'}</h3>
        <div className="inventory-table-wrap">
          <table className="inventory-table consonant-inventory-table">
            <thead><tr>
              <th scope="col">{lang === 'ru' ? 'Способ образования' : 'Manner'}</th><th scope="col">{lang === 'ru' ? 'Лабиальные' : 'Labial'}</th><th scope="col">{lang === 'ru' ? 'Дентальные' : 'Dental'}</th>
              <th scope="col">{lang === 'ru' ? 'Альвеолярные' : 'Alveolar'}</th><th scope="col">{lang === 'ru' ? 'Палатальные' : 'Palatal'}</th><th scope="col">{lang === 'ru' ? 'Велярные' : 'Velar'}</th>
              <th scope="col">{lang === 'ru' ? 'Увулярные' : 'Uvular'}</th><th scope="col">{lang === 'ru' ? 'Фарингальные' : 'Pharyngeal'}</th>
            </tr></thead>
            <tbody>
              <tr><th scope="row">{lang === 'ru' ? 'Взрывные' : 'Stops'}</th>
                <td><span className="inventory-cyrillic">п</span><span className="inventory-latin">p</span></td><td></td>
                <td><span className="inventory-cyrillic">т</span><span className="inventory-latin">t</span></td>
                <td><span className="inventory-cyrillic">т</span><span className="inventory-latin">tʲ</span></td>
                <td><span className="inventory-cyrillic">к</span><span className="inventory-latin">k</span></td>
                <td><span className="inventory-cyrillic">ӄ</span><span className="inventory-latin">q</span></td><td><span className="inventory-latin">ʔ¹</span></td>
              </tr>
              <tr><th scope="row">{lang === 'ru' ? 'Аффрикаты' : 'Affricates'}</th><td></td>
                <td><span className="inventory-cyrillic">ц</span><span className="inventory-variant">ts</span></td>
                <td colSpan={2}><span className="inventory-cyrillic">ч</span><span className="inventory-latin">tɕ</span></td><td></td><td></td><td></td>
              </tr>
              <tr><th scope="row">{lang === 'ru' ? 'Носовые' : 'Nasals'}</th><td><span className="inventory-cyrillic">м</span><span className="inventory-latin">m</span></td>
                <td></td><td><span className="inventory-cyrillic">н</span><span className="inventory-latin">n</span></td>
                <td><span className="inventory-cyrillic">нь²</span><span className="inventory-latin">ɲ</span></td>
                <td><span className="inventory-cyrillic">ӈ</span><span className="inventory-latin">ŋ</span></td><td></td><td></td>
              </tr>
              <tr><th scope="row">{lang === 'ru' ? 'Вибранты' : 'Trills'}</th><td></td><td></td>
                <td><span className="inventory-cyrillic">р</span><span className="inventory-variant">r</span></td><td></td><td></td><td></td><td></td>
              </tr>
              <tr><th scope="row">{lang === 'ru' ? 'Фрикативные' : 'Fricatives'}</th>
                <td colSpan={2}><span className="inventory-cyrillic">в</span><span className="inventory-latin">v</span></td>
                <td><span className="inventory-cyrillic">с</span><span className="inventory-variant">s</span></td>
                <td></td><td></td><td></td><td></td>
              </tr>
              <tr><th scope="row">{lang === 'ru' ? 'Аппроксиманты' : 'Approximants'}</th>
                <td><span className="inventory-variant">β</span><span className="inventory-cyrillic">в’</span><span className="inventory-latin">w</span></td>
                <td></td><td><span className="inventory-cyrillic">л</span><span className="inventory-latin">l</span></td>
                <td className="inventory-stacked-cell">
                  <span><span className="inventory-cyrillic">й³</span><span className="inventory-latin">j</span></span>
                  <span><span className="inventory-cyrillic">ль²</span><span className="inventory-latin">ʎ</span></span>
                </td>
                <td><span className="inventory-cyrillic">г</span><span className="inventory-latin">ɣ</span></td><td></td>
                <td><span className="inventory-cyrillic">г’</span><span className="inventory-latin">h</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="graphic-notes consonant-notes">
        <h3>{lang === 'ru' ? 'Примечания к таблице' : 'Notes'}</h3>
        <ol>
          <li>{lang === 'ru' ? 'Гортанный смычный не включается А. Н. Жуковой в состав согласных фонем.' : 'The glottal stop is not included in A. N. Zhukova’s inventory of consonant phonemes.'}</li>
          <li>{lang === 'ru' ? 'Палатальные согласные также могут обозначаться йотированным гласным, следующим за согласным.' : 'Palatal consonants can also be represented by an iotated vowel following the consonant.'}</li>
          <li>{lang === 'ru' ? <>Звук <span className="inventory-latin">j</span> в интервокальном положении также обозначается йотированным гласным (вторым).</> : <>The sound <span className="inventory-latin">j</span> in intervocalic position is also represented by the second iotated vowel.</>}</li>
        </ol>
      </div>

      <div className="inventory-section">
        <h3>{lang === 'ru' ? 'Гласные' : 'Vowels'}</h3>
        <div className="inventory-table-wrap">
          <table className="inventory-table vowel-inventory-table">
            <thead><tr><th scope="col">{lang === 'ru' ? 'Подъём' : 'Height'}</th><th scope="col">{lang === 'ru' ? 'Передний ряд' : 'Front'}</th><th scope="col">{lang === 'ru' ? 'Средний ряд' : 'Central'}</th><th scope="col">{lang === 'ru' ? 'Задний ряд' : 'Back'}</th></tr></thead>
            <tbody>
              <tr><th scope="row">{lang === 'ru' ? 'Верхний' : 'Close'}</th><td><span className="inventory-cyrillic">и</span><span className="inventory-latin">i</span></td><td></td><td><span className="inventory-cyrillic">у</span><span className="inventory-latin">u</span></td></tr>
              <tr><th scope="row">{lang === 'ru' ? 'Средний' : 'Mid'}</th><td><span className="inventory-cyrillic">э</span><span className="inventory-latin">e</span></td><td><span className="inventory-cyrillic">ы</span><span className="inventory-latin">ə</span></td><td><span className="inventory-cyrillic">о</span><span className="inventory-latin">o</span></td></tr>
              <tr><th scope="row">{lang === 'ru' ? 'Нижний' : 'Open'}</th><td></td><td><span className="inventory-cyrillic">а</span><span className="inventory-latin">a</span></td><td></td></tr>
            </tbody>
          </table>
        </div>
      </div>

    </section>
  </section>
}

function getRoute(): Route {
  const hash = window.location.hash.slice(1)
  return hash === 'dictionary' || hash === 'transliterator' || hash === 'corpus' ? hash : 'home'
}

export default function App() {
  const [route, setRoute] = useState<Route>(getRoute)
  const [menuOpen, setMenuOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [lang, setLang] = useState<Language>(() => window.localStorage.getItem('koryaklang-language') === 'en' ? 'en' : 'ru')

  useEffect(() => { window.localStorage.setItem('koryaklang-language', lang); document.documentElement.lang = lang }, [lang])

  const localizedRoutes = routes.map(item => ({ ...item, label: lang === 'ru' ? item.label : ({ home: 'home', dictionary: 'dictionary', transliterator: 'transliterator', corpus: 'corpus' } as Record<Route, string>)[item.id] }))

  useEffect(() => {
    const onHashChange = () => { setRoute(getRoute()); setMenuOpen(false); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => { document.title = `KoryakLang | ${localizedRoutes.find(item => item.id === route)?.label}` }, [route, lang])

  return <div className={`app-shell ${menuOpen ? 'menu-open' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <button className="scrim" type="button" aria-label={lang === 'ru' ? 'Закрыть меню' : 'Close menu'} onClick={() => setMenuOpen(false)} />
    <aside className="sidebar" aria-label={lang === 'ru' ? 'Основная навигация' : 'Main navigation'}>
      <div className="sidebar-top">
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
        <button className="icon-button collapse-button" type="button" aria-label={lang === 'ru' ? 'Свернуть меню' : 'Collapse menu'} onClick={() => setCollapsed(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <button className="icon-button mobile-close" type="button" aria-label={lang === 'ru' ? 'Закрыть меню' : 'Close menu'} onClick={() => setMenuOpen(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <nav className="nav-list">
        {localizedRoutes.map(item => <a key={item.id} href={`#${item.id}`} className={route === item.id ? 'active' : ''} aria-current={route === item.id ? 'page' : undefined}>{item.label}</a>)}
      </nav>
      <div className="sidebar-footer">
        <div className="language-switch" aria-label={lang === 'ru' ? 'Язык сайта' : 'Website language'}>
          <button className={lang === 'en' ? 'language-option active' : 'language-option'} type="button" onClick={() => setLang('en')} aria-pressed={lang === 'en'}>ENG</button>
          <span aria-hidden="true">·</span>
          <button className={lang === 'ru' ? 'language-option active' : 'language-option'} type="button" onClick={() => setLang('ru')} aria-pressed={lang === 'ru'}>RUS</button>
        </div>
        <p>Иван Дергаев</p><a href="mailto:iadergaev@gmail.com">iadergaev@gmail.com</a>
      </div>
    </aside>
    <div className="page">
      <header className="mobile-header">
        <button className="icon-button" type="button" aria-label={lang === 'ru' ? 'Открыть меню' : 'Open menu'} onClick={() => {
          if (window.matchMedia('(max-width: 760px)').matches) {
            setCollapsed(false)
            setMenuOpen(true)
          } else {
            setCollapsed(value => !value)
          }
        }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
      </header>
      <main>{route === 'home' ? <HomePage lang={lang} /> : route === 'dictionary' ? <DictionaryPage lang={lang} /> : route === 'transliterator' ? <TransliteratorPage lang={lang} /> : <EmptyPage lang={lang} />}</main>
    </div>
  </div>
}
