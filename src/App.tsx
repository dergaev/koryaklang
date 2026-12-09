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

// Рабочая латиница по таблице фонетического инвентаря.
// Разделитель · вводится только для сохранения обратимости в неоднозначных
// последовательностях: тс ≠ ц, йа ≠ я, йо ≠ ё и т. п.
const cyrillicLetterMap: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'ɣ', д: 'd', е: 'je', ё: 'jo', ж: 'ž', з: 'z',
  и: 'i', й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'tɕ', ш: 'š', щ: 'šč',
  ъ: 'ʔ', ы: 'ə', ь: 'ʹ', э: 'e', ю: 'ju', я: 'ja', ӄ: 'q', ӈ: 'ŋ',
}

const latinToCyrillicTokens: [string, string][] = [
  ['j·a', 'йа'], ['j·e', 'йэ'], ['j·o', 'йо'], ['j·u', 'йу'], ['t·s', 'тс'],
  ['tʲ', 'ть'], ['tɕ', 'ч'], ['ts', 'ц'], ['šč', 'щ'],
  ['ɲ', 'нь'], ['ʎ', 'ль'], ['ɣ', 'г'], ['ŋ', 'ӈ'], ['ə', 'ы'], ['ʔ', 'ъ'],
  ['ʹ', 'ь'], ['ʼ', '’'], ['ž', 'ж'], ['š', 'ш'],
  ['je', 'е'], ['jo', 'ё'], ['ju', 'ю'], ['ja', 'я'],
  ['w', 'в’'], ['h', 'г’'], ['q', 'ӄ'],
  ['a', 'а'], ['b', 'б'], ['v', 'в'], ['d', 'д'], ['e', 'э'], ['i', 'и'],
  ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'],
  ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['f', 'ф'], ['x', 'х'], ['z', 'з'],
]

function preserveLetterCase(source: string, result: string) {
  const letters = Array.from(source).filter(character => /\p{L}/u.test(character))
  if (!letters.length) return result
  const casedLetters = letters.filter(character => character.toLocaleLowerCase('ru') !== character.toLocaleUpperCase('ru'))
  const allUpper = casedLetters.length > 0 && casedLetters.every(character => character === character.toLocaleUpperCase('ru'))
  if (allUpper) return result.toLocaleUpperCase('ru')
  if (/^\p{Lu}/u.test(source)) return result.length
    ? result[0].toLocaleUpperCase('ru') + result.slice(1)
    : result
  return result
}

function transliterateHeadword(value: string) {
  return transliterateCyrillicToLatin(value).toLocaleLowerCase('ru')
}

function transliterateCyrillicToLatin(value: string) {
  const source = replaceApostropheVariants(value.normalize('NFC'))
  let result = ''

  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    const next = source[index + 1]
    let token = character
    let converted: string | undefined

    // Сочетания, обозначающие отдельные согласные в рабочей транскрипции.
    const pair = character + (next ?? '')
    const specialPairs: Record<string, string> = {
      "в'": 'w', "г'": 'h', нь: 'ɲ', ль: 'ʎ', ть: 'tʲ', тс: 't·s',
    }
    if (specialPairs[pair.toLocaleLowerCase('ru')]) {
      token = pair
      converted = specialPairs[pair.toLocaleLowerCase('ru')]
      index++
    } else if (character.toLocaleLowerCase('ru') === 'й' && ['а', 'э', 'о', 'у'].includes((next ?? '').toLocaleLowerCase('ru'))) {
      // Без точки j·a совпало бы с я, а j·o — с ё.
      token = character
      converted = 'j·'
    } else {
      converted = cyrillicLetterMap[character.toLocaleLowerCase('ru')]
    }

    result += converted === undefined ? character : preserveLetterCase(token, converted)
  }
  return result
}

function transliterateLatinToCyrillic(value: string) {
  const source = value.normalize('NFC')
    .replace(/[áéíóúÁÉÍÓÚ]/g, character => character.normalize('NFD'))
    .replace(/[’‘ʻ＇′´`']/g, 'ʼ')
    .replace(/t[͜͡]ɕ/giu, 'tɕ')
    .replace(/t[͜͡]s/giu, 'ts')
  let result = ''

  for (let index = 0; index < source.length;) {
    const rest = source.slice(index)
    const token = latinToCyrillicTokens.find(([latin]) => rest.toLocaleLowerCase('ru').startsWith(latin))
    if (!token) {
      result += source[index]
      index++
      continue
    }
    const [latin, cyrillic] = token
    result += preserveLetterCase(source.slice(index, index + latin.length), cyrillic)
    index += latin.length
  }
  return result
}

// Нормализация латинского запроса повторяет уже существующие поисковые
// сближения кириллических вариантов: q/k, ŋ/ɲ/n, ə/e, h/ɣ, w/v, ʎ/l.
function normalizeLatinHeadword(value: string) {
  return replaceApostropheVariants(value.normalize('NFD').replace(/\u0301/g, '').normalize('NFC'))
    .toLocaleLowerCase('ru')
    .replace(/·/g, '')
    .replace(/v'/g, 'w')
    .replace(/g'/g, 'h')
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
        </a>
        <a className="feature-card" href="#corpus">
          <h3>Корпус</h3><p>Тексты на корякском языке и поиск по материалам.</p>
          <span className="card-action">Открыть →</span>
        </a>
      </div>
    </section>
  </>
}

function EmptyPage() {
  return <section className="placeholder">
    <img src={`${import.meta.env.BASE_URL}assets/raven.png`} alt="" />
    <p className="raven-caption">кар-кар</p>
    <h1>Кажется, тут пока ничего нет</h1>
    <a className="text-link" href="#home">На главную</a>
  </section>
}

function DictionaryPage() {
  const [articles, setArticles] = useState<Article[]>([])
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>('headword')
  const [loadError, setLoadError] = useState('')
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
      .catch(() => setLoadError('Не удалось загрузить словарные данные.'))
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
      translation: splitTranslationParts(article.definition ?? ''),
    }
  }), [articles])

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
      catch { return { items: [] as Article[], total: 0, error: 'Некорректное регулярное выражение.' } }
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
      <h1>Словарь</h1>
      <p>Ищите по корякскому заголовку кириллицей или латиницей либо по русскому переводу. Поиск учитывает близкие по звучанию варианты. Источник: Т. А. Молл, Корякско-русский словарь, 1960.</p>
    </header>
    <form className="search-panel" role="search" onSubmit={event => event.preventDefault()}>
      <label htmlFor="dictionary-search">Поисковый запрос</label>
      <div className="search-row">
        <input ref={inputRef} id="dictionary-search" type="search" value={query}
          onChange={event => { setQuery(event.target.value); setBrowseStart(null); setBrowseTargetId(null) }} placeholder="Введите запрос" autoComplete="off" />
        <button className="button primary-button" type="submit">Найти</button>
      </div>
      <div className="keyboard" aria-label="Специальные символы">
        <span>Спецсимволы</span>
        {['ӄ', 'ӈ', "'"].map(letter => <button key={letter} type="button" onClick={() => addLetter(letter)}>{letter}</button>)}
      </div>
      <fieldset className="mode-switcher">
        <legend>Режим поиска</legend>
        {([['headword', 'По заголовку'], ['translation', 'По переводу'], ['regex', 'Регулярное выражение']] as [Mode, string][]).map(([value, label]) => <label key={value}>
          <input type="radio" name="search-mode" checked={mode === value} onChange={() => { setMode(value); setBrowseStart(null); setBrowseTargetId(null) }} /><span>{label}</span>
        </label>)}
      </fieldset>
      <p className="hint">{mode === 'headword'
        ? 'Введите заголовок кириллицей или латиницей; поиск учитывает фонетические и графические варианты.'
        : mode === 'translation'
          ? 'Поиск учитывает близость написания слов'
          : 'Регулярное выражение ищет точное совпадение'}</p>
    </form>
    <div className="results-heading" aria-live="polite">
      <p>{loadError || search.error || (!articles.length ? 'Загружаем словарь…' : query
        ? search.total ? `Найдено: ${search.total} · показано ${pageItems.length}` : 'Ничего не найдено'
        : 'Введите запрос, чтобы начать поиск')}</p>
    </div>
    </>}
    {browsing && <button className="icon-button dictionary-back-button" type="button" onClick={() => { setBrowseStart(null); setBrowseTargetId(null); setBrowseSelectedId(null) }} aria-label="Назад к поиску" title="Назад к поиску">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      <span>назад</span>
    </button>}
    <div className="dictionary-results">
      {pageItems.map(article => <article className={`dictionary-entry${browsing && browseSelectedId === article.id ? ' is-selected' : ''}`} id={`dictionary-entry-${article.id}`} key={article.id}>
        <div className="dictionary-headword">
          <h2>{browsing
            ? replaceApostropheVariants(article.headword)
            : <button className="headword-link" type="button" onClick={() => openAround(article)}>{replaceApostropheVariants(article.headword)}</button>}</h2>
          <p className="headword-transliteration" lang="und" aria-label={`Латинская транслитерация: ${transliterateHeadword(article.headword)}`}>
            {transliterateHeadword(article.headword)}
          </p>
        </div>
        <p>{renderDefinition(article.definition ?? '')}</p>
      </article>)}
    </div>
    {pageCount > 1 && <nav className="pagination" aria-label="Страницы словаря">
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(-1)} disabled={currentPage === 0} aria-label="Предыдущая страница">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <span>{currentPage + 1} / {pageCount}</span>
      <button className="icon-button page-arrow" type="button" onClick={() => changePage(1)} disabled={currentPage >= pageCount - 1} aria-label="Следующая страница">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
    </nav>}
  </section>
}



function TransliteratorPage() {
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
      <h1>Транслитератор</h1>
      <p>Преобразование корякского текста между кириллической орфографией и рабочей латиницей. Введите или вставьте текст в любое из двух полей — второе обновится автоматически.</p>
    </header>

    <div className="transliterator-controls">
      <div>
        <p className="transliterator-kicker">Двустороннее преобразование</p>
        <p>Можно редактировать оба поля: направление определяется по тому, в каком поле вы вводите текст.</p>
      </div>
      <button className="button clear-button" type="button" onClick={clearFields} disabled={!cyrillic && !latin}>Очистить поля</button>
    </div>

    <div className="transliterator-grid">
      <section className="text-panel" aria-labelledby="cyrillic-panel-title">
        <div className="panel-heading">
          <label id="cyrillic-panel-title" htmlFor="transliterator-cyrillic">Кириллица</label>
          <button type="button" onClick={() => copyText(cyrillic, 'Кириллица')} disabled={!cyrillic}>Копировать</button>
        </div>
        <textarea id="transliterator-cyrillic" value={cyrillic} onChange={event => updateCyrillic(event.target.value)} placeholder="Введите или вставьте корякский текст кириллицей…" spellCheck={false} />
        <span className="character-count">{cyrillic.length} знаков</span>
      </section>
      <section className="text-panel output-panel" aria-labelledby="latin-panel-title">
        <div className="panel-heading">
          <label id="latin-panel-title" htmlFor="transliterator-latin">Рабочая латиница</label>
          <button type="button" onClick={() => copyText(latin, 'Латиница')} disabled={!latin}>Копировать</button>
        </div>
        <textarea id="transliterator-latin" value={latin} onChange={event => updateLatin(event.target.value)} placeholder="Введите или вставьте корякский текст рабочей латиницей…" spellCheck={false} />
        <span className="character-count">{latin.length} знаков</span>
      </section>
    </div>
    <p className="transliterator-status" role="status" aria-live="polite">{copyStatus || 'Преобразование выполняется автоматически при вводе.'}</p>
    <p className="transliterator-explanation">Средняя точка <code>·</code> появляется только в неоднозначных сочетаниях: <code>тс</code> → <code>t·s</code>, <code>йа</code> → <code>j·a</code>. Она разделяет соседние знаки и не обозначает отдельный звук.</p>

    <section className="alphabet-section" aria-labelledby="alphabet-title">
      <header className="alphabet-heading">
        <div>
          <p className="transliterator-kicker">Система записи</p>
          <h2 id="alphabet-title">О графике</h2>
        </div>
        <p>В таблицах приведены соответствия между кириллическими знаками и выбранной латинской графикой. Знаки в квадратных и круглых скобках сохранены по исходной таблице.</p>
      </header>

      <div className="inventory-section">
        <h3>Согласные</h3>
        <div className="inventory-table-wrap">
          <table className="inventory-table consonant-inventory-table">
            <thead><tr>
              <th scope="col">Способ образования</th><th scope="col">Лабиальные</th><th scope="col">Дентальные</th>
              <th scope="col">Альвеолярные</th><th scope="col">Палатальные</th><th scope="col">Велярные</th>
              <th scope="col">Увулярные</th><th scope="col">Фарингальные</th>
            </tr></thead>
            <tbody>
              <tr><th scope="row">Взрывные</th>
                <td><span className="inventory-cyrillic">п</span><span className="inventory-latin">p</span></td><td>—</td>
                <td><span className="inventory-cyrillic">т</span><span className="inventory-latin">t</span></td>
                <td><span className="inventory-cyrillic">т</span><span className="inventory-latin">tʲ</span><small>В поле ввода: ть ↔ tʲ</small></td>
                <td><span className="inventory-cyrillic">к</span><span className="inventory-latin">k</span></td>
                <td><span className="inventory-cyrillic">ӄ</span><span className="inventory-latin">q</span></td><td>— / (ʔ)¹</td>
              </tr>
              <tr><th scope="row">Аффрикаты</th><td>—</td>
                <td><span className="inventory-cyrillic">ц</span><span className="inventory-latin">[ts]</span></td>
                <td><span className="inventory-cyrillic">ч</span><span className="inventory-latin">tɕ</span></td>
                <td><span className="inventory-cyrillic">ч</span><span className="inventory-latin">tɕ</span></td><td>—</td><td>—</td><td>—</td>
              </tr>
              <tr><th scope="row">Носовые</th><td><span className="inventory-cyrillic">м</span><span className="inventory-latin">m</span></td>
                <td>—</td><td><span className="inventory-cyrillic">н</span><span className="inventory-latin">[n] (n)</span></td>
                <td><span className="inventory-cyrillic">нь²</span><span className="inventory-latin">ɲ</span></td>
                <td><span className="inventory-cyrillic">ӈ</span><span className="inventory-latin">ŋ</span></td><td>—</td><td>—</td>
              </tr>
              <tr><th scope="row">Вибранты</th><td>—</td><td>—</td>
                <td><span className="inventory-cyrillic">р</span><span className="inventory-latin">[r]</span></td><td>—</td><td>—</td><td>—</td><td>—</td>
              </tr>
              <tr><th scope="row">Фрикативные</th>
                <td><span className="inventory-cyrillic">в</span><span className="inventory-latin">v</span></td>
                <td><span className="inventory-cyrillic">в</span><span className="inventory-latin">v</span></td>
                <td><span className="inventory-cyrillic">с</span><span className="inventory-latin">[s]</span></td><td>—</td><td>—</td><td>—</td><td>—</td>
              </tr>
              <tr><th scope="row">Аппроксиманты</th>
                <td><span className="inventory-variant">[β] (v)</span><span className="inventory-cyrillic">в’</span><span className="inventory-latin">w</span></td>
                <td>—</td><td><span className="inventory-cyrillic">л</span><span className="inventory-latin">l</span></td>
                <td><span className="inventory-cyrillic">й³</span><span className="inventory-latin">j</span><span className="inventory-cyrillic">ль²</span><span className="inventory-latin">ʎ</span></td>
                <td><span className="inventory-cyrillic">г</span><span className="inventory-latin">ɣ</span></td><td>—</td>
                <td><span className="inventory-cyrillic">г’</span><span className="inventory-latin">h</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="inventory-section">
        <h3>Гласные</h3>
        <div className="inventory-table-wrap">
          <table className="inventory-table vowel-inventory-table">
            <thead><tr><th scope="col">Подъём</th><th scope="col">Передний ряд</th><th scope="col">Средний ряд</th><th scope="col">Задний ряд</th></tr></thead>
            <tbody>
              <tr><th scope="row">Верхний</th><td><span className="inventory-cyrillic">и</span><span className="inventory-latin">i</span></td><td>—</td><td><span className="inventory-cyrillic">у</span><span className="inventory-latin">u</span></td></tr>
              <tr><th scope="row">Средний</th><td><span className="inventory-cyrillic">э</span><span className="inventory-latin">e</span></td><td><span className="inventory-cyrillic">ы</span><span className="inventory-latin">ə</span></td><td><span className="inventory-cyrillic">о</span><span className="inventory-latin">o</span></td></tr>
              <tr><th scope="row">Нижний</th><td>—</td><td><span className="inventory-cyrillic">а</span><span className="inventory-latin">a</span></td><td>—</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="graphic-notes">
        <h3>Примечания к таблице</h3>
        <ol>
          <li>Гортанный смычный не включается А. Н. Жуковой в состав согласных фонем.</li>
          <li>Палатальные согласные также могут обозначаться йотированным гласным, следующим за согласным.</li>
          <li>Звук <span className="inventory-latin">j</span> в интервокальном положении также обозначается йотированным гласным (вторым).</li>
        </ol>
      </div>

      <div className="graphic-notes working-rules">
        <h3>Рабочие правила оформления и глоссирования</h3>
        <p className="rules-intro">Рабочие заметки по графике и глоссированию; список дополняется.</p>
        <ul>
          <li>Орфография — как у Голованевой (и как по букварю).</li>
          <li>Разделители — только «-» (внутри фонологической словоформы) и «=» для клитик.</li>
          <li>Заглавные и строчные буквы: в строке транскрипции — только строчные; в строке глосс — строчные, но имена собственные с заглавной буквы.</li>
          <li>Знаки вопроса и восклицания отделяются пробелом.</li>
          <li>Фальстарт (<code>…</code>) глоссируется как <code>fst</code>.</li>
          <li>Заимствования из русского обозначаются подстрочным <code>R</code> в строке глосс (подстрочный <code>C</code>).</li>
          <li>Code switching, code mixing и акцент поясняются в сноске и комментарии.</li>
          <li>Русские неосвоенные заимствования и слова на русском записываются в «наивной транскрипции», с надстрочной палатализацией (например, <code>Aljek</code>).</li>
          <li>Эпентезу не отделяем: гласный или неглоссируемый элемент всегда относим влево.</li>
          <li>Глоссируем фонологически, если это не оговорено в комментарии.</li>
          <li>Положение <code>h</code> — пока как по букварю.</li>
          <li>Остальное — в комментариях.</li>
        </ul>
      </div>

      <div className="graphic-notes transliteration-conventions">
        <h3>Обратимость транслитерации</h3>
        <p>Чтобы латинская запись однозначно возвращалась в кириллицу, <code>ц</code> передаётся как <code>ts</code>, а последовательность <code>тс</code> — как <code>t·s</code>. Аналогично <code>я</code> передаётся как <code>ja</code>, а последовательность <code>йа</code> — как <code>j·a</code>. Точка используется только как разделитель.</p>
        <p>Для гортанного смычного в транслитераторе предусмотрено техническое соответствие <code>ъ ↔ ʔ</code>; это не добавляет его в фонемный инвентарь.</p>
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

  useEffect(() => {
    const onHashChange = () => { setRoute(getRoute()); setMenuOpen(false); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => { document.title = `KoryakLang | ${routes.find(item => item.id === route)?.label}` }, [route])

  return <div className={`app-shell ${menuOpen ? 'menu-open' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <button className="scrim" type="button" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />
    <aside className="sidebar" aria-label="Основная навигация">
      <div className="sidebar-top">
        <a className="brand" href="#home"><img src={`${import.meta.env.BASE_URL}assets/koryaklang-logo.png`} alt="" /><span>KoryakLang</span></a>
        <button className="icon-button collapse-button" type="button" aria-label="Свернуть меню" onClick={() => setCollapsed(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <button className="icon-button mobile-close" type="button" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <nav className="nav-list">
        {routes.map(item => <a key={item.id} href={`#${item.id}`} className={route === item.id ? 'active' : ''} aria-current={route === item.id ? 'page' : undefined}>{item.label}</a>)}
      </nav>
      <div className="sidebar-footer"><p>Иван Дергаев</p><a href="mailto:iadergaev@gmail.com">iadergaev@gmail.com</a></div>
    </aside>
    <div className="page">
      <header className="mobile-header">
        <button className="icon-button" type="button" aria-label="Открыть меню" onClick={() => {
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
      <main>{route === 'home' ? <HomePage /> : route === 'dictionary' ? <DictionaryPage /> : route === 'transliterator' ? <TransliteratorPage /> : <EmptyPage />}</main>
    </div>
  </div>
}
