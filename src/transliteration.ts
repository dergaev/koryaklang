const apostropheVariants = /[’‘ʼʻʹ＇′´`]/g

function replaceApostropheVariants(value: string) {
  return value.replace(apostropheVariants, "'")
}

function preserveLetterCase(source: string, result: string) {
  const letters = Array.from(source).filter(character => /\p{L}/u.test(character))
  if (!letters.length) return result
  const casedLetters = letters.filter(character => character.toLocaleLowerCase('ru') !== character.toLocaleUpperCase('ru'))
  const allUpper = casedLetters.length > 0 && casedLetters.every(character => character === character.toLocaleUpperCase('ru'))
  // A single uppercase Cyrillic letter may expand to two Latin letters
  // (я → Ja), so it should be title-cased rather than treated as an acronym.
  if (allUpper && casedLetters.length > 1) return result.toLocaleUpperCase('ru')
  if (/^\p{Lu}/u.test(source)) return result.length
    ? result[0].toLocaleUpperCase('ru') + result.slice(1)
    : result
  return result
}

function preserveWholeInputCase(source: string, result: string) {
  const letters = Array.from(source).filter(character => /\p{L}/u.test(character))
  const casedLetters = letters.filter(character => character.toLocaleLowerCase('ru') !== character.toLocaleUpperCase('ru'))
  const allUpper = casedLetters.length > 1 && casedLetters.every(character => character === character.toLocaleUpperCase('ru'))
  return allUpper ? result.toLocaleUpperCase('ru') : result
}

type CyrillicToken = {
  source: string
  lower: string
  kind: 'consonant' | 'vowel' | 'iotated' | 'separator' | 'boundary' | 'other' | 'mark'
  latin?: string
  vowel?: string
  alreadyPalatal?: boolean
}

const cyrillicPairs: Record<string, { latin: string; alreadyPalatal?: boolean }> = {
  "в'": { latin: 'w' },
  "г'": { latin: 'h' },
  нь: { latin: 'ɲ', alreadyPalatal: true },
  ль: { latin: 'ʎ', alreadyPalatal: true },
  ть: { latin: 'tʲ', alreadyPalatal: true },
}

const consonantMap: Record<string, string> = {
  б: 'b', в: 'v', г: 'ɣ', д: 'd', ж: 'ž', з: 'z', й: 'j', к: 'k', л: 'l', м: 'm',
  н: 'n', п: 'p', р: 'r', с: 's', т: 't', ф: 'f', х: 'x', ц: 'ts', ч: 'tɕ', ш: 'š',
  щ: 'šč', ӄ: 'q', ӈ: 'ŋ',
}

const simpleVowelMap: Record<string, string> = {
  а: 'a', и: 'i', о: 'o', у: 'u', э: 'e', ы: 'ə',
}

const iotatedVowels: Record<string, string> = {
  е: 'e', ё: 'o', ю: 'u', я: 'a',
}

function isBoundaryCharacter(character: string) {
  return /[\s\p{P}\p{S}]/u.test(character)
}

function tokenizeCyrillic(value: string): CyrillicToken[] {
  const source = Array.from(replaceApostropheVariants(value.normalize('NFC')))
  const tokens: CyrillicToken[] = []

  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    const next = source[index + 1] ?? ''
    const pair = (character + next).toLocaleLowerCase('ru')
    const pairMapping = cyrillicPairs[pair]
    const followingLower = (source[index + 2] ?? '').toLocaleLowerCase('ru')
    const splitBeforeIotated = ['нь', 'ль', 'ть'].includes(pair) && Object.prototype.hasOwnProperty.call(iotatedVowels, followingLower)

    if (pairMapping && !splitBeforeIotated) {
      tokens.push({
        source: character + next,
        lower: pair,
        kind: 'consonant',
        latin: pairMapping.latin,
        alreadyPalatal: pairMapping.alreadyPalatal,
      })
      index++
      continue
    }

    const lower = character.toLocaleLowerCase('ru')
    if (Object.prototype.hasOwnProperty.call(iotatedVowels, lower)) {
      tokens.push({ source: character, lower, kind: 'iotated', vowel: iotatedVowels[lower] })
    } else if (Object.prototype.hasOwnProperty.call(simpleVowelMap, lower)) {
      tokens.push({ source: character, lower, kind: 'vowel', latin: simpleVowelMap[lower] })
    } else if (lower === 'ъ' || lower === 'ь') {
      tokens.push({ source: character, lower, kind: 'separator', latin: lower === 'ъ' ? 'ʔ' : 'ʹ' })
    } else if (Object.prototype.hasOwnProperty.call(consonantMap, lower)) {
      tokens.push({ source: character, lower, kind: 'consonant', latin: consonantMap[lower] })
    } else if (/\p{M}/u.test(character)) {
      tokens.push({ source: character, lower, kind: 'mark' })
    } else if (isBoundaryCharacter(character)) {
      tokens.push({ source: character, lower, kind: 'boundary' })
    } else {
      tokens.push({ source: character, lower, kind: 'other' })
    }
  }
  return tokens
}

function palatalizeConsonant(token: CyrillicToken) {
  if (token.alreadyPalatal) return token.latin ?? ''
  if (token.lower === 'н') return 'ɲ'
  if (token.lower === 'л') return 'ʎ'
  if (token.lower === 'т') return 'tʲ'
  // Й is already the glide itself; other consonants retain a visible
  // palatalization mark so that е/э, я/а, ё/о and ю/у stay distinguishable.
  if (token.lower === 'й') return token.latin ?? ''
  return `${token.latin ?? token.source}ʲ`
}

/**
 * Koryak orthography: е, ё, ю, я represent j+vowel word-initially,
 * after vowels, and after separating ъ/ь. After consonants they mark
 * consonant palatalization instead of adding a separate j glide.
 */
export function transliterateCyrillicToLatin(value: string) {
  const tokens = tokenizeCyrillic(value)
  let result = ''

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    const next = tokens[index + 1]

    // An explicit й before a plain a/e/o/u is distinguished from the
    // corresponding iotated vowel with a middle dot (йа ≠ я, etc.).
    if (token.kind === 'consonant' && token.lower === 'й' && next?.kind === 'vowel' &&
      ['a', 'e', 'o', 'u'].includes(next.latin ?? '')) {
      result += preserveLetterCase(token.source, 'j')
      result += '·'
      result += preserveLetterCase(next.source, next.latin ?? '')
      index++
      continue
    }

    if (token.kind === 'consonant' && next?.kind === 'iotated') {
      const consonant = palatalizeConsonant(token)
      result += preserveLetterCase(token.source, consonant)
      result += preserveLetterCase(next.source, next.vowel ?? '')
      index++
      continue
    }

    // Keep an explicit soft sign visible before an ordinary vowel; otherwise
    // e.g. льа and ля would collapse to the same Latin form.
    if (token.kind === 'consonant' && token.alreadyPalatal && next?.kind === 'vowel') {
      result += preserveLetterCase(token.source, `${token.latin ?? ''}ʹ`)
      result += preserveLetterCase(next.source, next.latin ?? '')
      index++
      continue
    }

    if (token.kind === 'iotated') {
      let previous: CyrillicToken | undefined
      for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
        if (tokens[previousIndex].kind !== 'mark') {
          previous = tokens[previousIndex]
          break
        }
      }
      const hasGlide = !previous || previous.kind === 'vowel' || previous.kind === 'iotated' ||
        previous.kind === 'separator' || previous.kind === 'boundary' || previous.kind === 'other'
      const converted = `${hasGlide ? 'j' : ''}${token.vowel ?? ''}`
      result += preserveLetterCase(token.source, converted)
      continue
    }

    const converted = token.latin
    result += converted === undefined ? token.source : preserveLetterCase(token.source, converted)
  }

  return preserveWholeInputCase(value, result)
}

const iotatedCyrillicByLatin: Record<string, string> = {
  a: 'я', e: 'е', o: 'ё', u: 'ю',
}

const plainVowelCyrillicByLatin: Record<string, string> = {
  a: 'а', e: 'э', i: 'и', o: 'о', u: 'у', ə: 'ы',
}

const baseLatinToCyrillic: [string, string][] = [
  ['tɕ', 'ч'], ['ts', 'ц'], ['šč', 'щ'],
  ['ɣ', 'г'], ['ŋ', 'ӈ'], ['ə', 'ы'], ['ʔ', 'ъ'], ['ʹ', 'ь'], ['ʼ', '’'],
  ['ž', 'ж'], ['š', 'ш'], ['w', 'в’'], ['h', 'г’'], ['q', 'ӄ'],
  ['a', 'а'], ['b', 'б'], ['v', 'в'], ['d', 'д'], ['e', 'э'], ['i', 'и'],
  ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'],
  ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['f', 'ф'], ['x', 'х'], ['z', 'з'],
]

function previousSignificantLatinCharacter(source: string, index: number) {
  for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
    const character = source[previousIndex]
    if (/\p{M}/u.test(character)) continue
    return character.toLocaleLowerCase('ru')
  }
  return ''
}

function latinJIsGlide(source: string, index: number) {
  const previous = previousSignificantLatinCharacter(source, index)
  return !previous || /[\s\p{P}\p{S}]/u.test(previous) || /[aeiouə]/u.test(previous) || previous === 'ʔ' || previous === 'ʹ'
}

function cased(source: string, result: string) {
  return preserveLetterCase(source, result)
}

/** Convert working Latin back to the Koryak Cyrillic spelling. */
export function transliterateLatinToCyrillic(value: string) {
  const source = value.normalize('NFC')
    .replace(/[áéíóúÁÉÍÓÚ]/g, character => character.normalize('NFD'))
    .replace(/[’‘ʻ＇′´`']/g, 'ʼ')
    .replace(/t[͜͡]ɕ/giu, 'tɕ')
    .replace(/t[͜͡]s/giu, 'ts')

  let result = ''
  for (let index = 0; index < source.length;) {
    const rest = source.slice(index)
    const lowerRest = rest.toLocaleLowerCase('ru')

    // Accept older pasted forms that used a middle dot to make j explicit.
    const dotted = /^j·([aeou])/iu.exec(rest)
    if (dotted) {
      const vowel = dotted[1].toLocaleLowerCase('ru')
      result += cased(dotted[0], `й${plainVowelCyrillicByLatin[vowel]}`)
      index += dotted[0].length
      continue
    }

    // Preserve an explicit Cyrillic soft sign in sequences such as льа/ньэ/тьо.
    const explicitSoftPair = [
      { latin: 'tʲʹ', cyrillic: 'ть' },
      { latin: 'ɲʹ', cyrillic: 'нь' },
      { latin: 'ʎʹ', cyrillic: 'ль' },
    ].find(item => lowerRest.startsWith(item.latin))
    if (explicitSoftPair) {
      const vowel = rest[explicitSoftPair.latin.length]?.toLocaleLowerCase('ru')
      if (vowel && Object.prototype.hasOwnProperty.call(plainVowelCyrillicByLatin, vowel)) {
        const consumed = rest.slice(0, explicitSoftPair.latin.length + 1)
        result += cased(consumed, explicitSoftPair.cyrillic + plainVowelCyrillicByLatin[vowel])
        index += consumed.length
      } else {
        result += cased(rest.slice(0, explicitSoftPair.latin.length), explicitSoftPair.cyrillic)
        index += explicitSoftPair.latin.length
      }
      continue
    }

    // The dedicated palatal symbols stand for the consonant plus a following
    // iotated vowel when a vowel immediately follows; otherwise they are standalone.
    const palatalSpecial = [
      { latin: 'tʲ', cyrillic: 'т' },
      { latin: 'ɲ', cyrillic: 'н' },
      { latin: 'ʎ', cyrillic: 'л' },
    ].find(item => lowerRest.startsWith(item.latin))
    if (palatalSpecial) {
      const afterConsonant = rest.slice(palatalSpecial.latin.length)
      const nextVowel = afterConsonant[0]?.toLocaleLowerCase('ru')
      if (nextVowel && Object.prototype.hasOwnProperty.call(iotatedCyrillicByLatin, nextVowel)) {
        const consumed = rest.slice(0, palatalSpecial.latin.length + 1)
        result += cased(consumed, palatalSpecial.cyrillic + iotatedCyrillicByLatin[nextVowel])
        index += consumed.length
      } else {
        result += cased(rest.slice(0, palatalSpecial.latin.length), palatalSpecial.cyrillic + 'ь')
        index += palatalSpecial.latin.length
      }
      continue
    }

    // A standalone j is written with the next vowel as я/е/ё/ю only in
    // word-initial, postvocalic, or post-separator position.
    if (lowerRest[0] === 'j') {
      const nextVowel = lowerRest[1]
      if (nextVowel && Object.prototype.hasOwnProperty.call(iotatedCyrillicByLatin, nextVowel)) {
        const consumed = source.slice(index, index + 2)
        if (latinJIsGlide(source, index)) {
          result += cased(consumed, iotatedCyrillicByLatin[nextVowel])
        } else {
          result += cased(consumed, `й${plainVowelCyrillicByLatin[nextVowel]}`)
        }
        index += 2
        continue
      }
    }

    // Generic consonant palatalization: Cʲ + vowel corresponds to C + я/е/ё/ю.
    const baseToken = baseLatinToCyrillic.find(([latin]) => lowerRest.startsWith(latin))
    if (baseToken) {
      const [latin, cyrillic] = baseToken
      const afterBase = rest.slice(latin.length)
      if (afterBase[0] === 'ʲ') {
        const nextVowel = afterBase[1]?.toLocaleLowerCase('ru')
        if (nextVowel && Object.prototype.hasOwnProperty.call(iotatedCyrillicByLatin, nextVowel)) {
          const consumed = rest.slice(0, latin.length + 2)
          result += cased(consumed, cyrillic + iotatedCyrillicByLatin[nextVowel])
          index += consumed.length
        } else {
          const consumed = rest.slice(0, latin.length + 1)
          result += cased(consumed, cyrillic + 'ь')
          index += consumed.length
        }
        continue
      }
      result += cased(rest.slice(0, latin.length), cyrillic)
      index += latin.length
      continue
    }

    result += source[index]
    index++
  }
  return preserveWholeInputCase(value, result)
}
