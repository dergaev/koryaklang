/**
 * Generate English translations for the Koryak dictionary definitions.
 *
 * Uses Google Translate's public web endpoint (not an official paid API).
 * It may be rate-limited or change without notice. For a production workflow,
 * replace translateText() with an approved translation provider.
 *
 * Run: npm run translate:en
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'public/assets/koryak-dictionary.json')
const outputPath = path.join(root, 'public/assets/koryak-dictionary-en.json')
const cachePath = path.join(root, '.translation-cache-en.json')
const source = JSON.parse(await fs.readFile(sourcePath, 'utf8'))
let cache = {}
try { cache = JSON.parse(await fs.readFile(cachePath, 'utf8')) } catch { /* first run */ }

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function protectReferences(text) {
  const references = []
  const protectedText = text.replace(/\[ref\]([\s\S]*?)\[\/ref\]/gi, (_, word) => {
    const token = `ZXQREF${references.length}QXZ`
    references.push(word)
    return token
  })
  return { protectedText, references }
}

function restoreReferences(text, references) {
  return text.replace(/ZXQREF(\d+)QXZ/g, (_, index) => `[ref]${references[Number(index)] ?? ''}[/ref]`)
}

async function translateText(text) {
  const { protectedText, references } = protectReferences(text)
  if (process.env.DEEPL_AUTH_KEY) {
    const response = await fetch('https://api-free.deepl.com/v2/translate', {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${process.env.DEEPL_AUTH_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: [protectedText], source_lang: 'RU', target_lang: 'EN-US' }),
    })
    if (!response.ok) throw new Error(`DeepL returned HTTP ${response.status}`)
    const payload = await response.json()
    return restoreReferences(payload.translations?.[0]?.text ?? '', references)
  }
  const url = new URL('https://translate.googleapis.com/translate_a/single')
  url.searchParams.set('client', 'gtx')
  url.searchParams.set('sl', 'ru')
  url.searchParams.set('tl', 'en')
  url.searchParams.set('dt', 't')
  url.searchParams.set('q', protectedText)

  let lastError
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 KoryakLang dictionary translation' } })
      if (!response.ok) throw new Error(`Translation service returned HTTP ${response.status}`)
      const payload = await response.json()
      const translated = (payload[0] ?? []).map(segment => segment?.[0] ?? '').join('')
      if (!translated) throw new Error('Empty translation returned')
      return restoreReferences(translated, references)
    } catch (error) {
      lastError = error
      await sleep(500 * (attempt + 1))
    }
  }
  throw lastError
}

const uniqueDefinitions = [...new Set(source.map(item => String(item.definition ?? '').trim()).filter(Boolean))]
const missing = uniqueDefinitions.filter(definition => !cache[definition])
console.log(`Dictionary entries: ${source.length}`)
console.log(`Unique definitions: ${uniqueDefinitions.length}`)
console.log(`Already translated: ${uniqueDefinitions.length - missing.length}`)
console.log(`To translate: ${missing.length}`)

let completed = 0
let nextIndex = 0
const worker = async () => {
  while (true) {
    const index = nextIndex++
    if (index >= missing.length) return
    const definition = missing[index]
    cache[definition] = await translateText(definition)
    completed++
    if (completed % 25 === 0 || completed === missing.length) {
      await fs.writeFile(cachePath, JSON.stringify(cache, null, 2) + '\n')
      await fs.writeFile(outputPath, JSON.stringify(Object.fromEntries(source.map(item => [String(item.id), cache[String(item.definition ?? '').trim()] ?? ''])), null, 2) + '\n')
      console.log(`${completed}/${missing.length} translated`)
    }
    await sleep(120)
  }
}
await Promise.all(Array.from({ length: 3 }, () => worker()))

const byId = Object.fromEntries(source.map(item => [String(item.id), cache[String(item.definition ?? '').trim()] ?? '']))
await fs.writeFile(cachePath, JSON.stringify(cache, null, 2) + '\n')
await fs.writeFile(outputPath, JSON.stringify(byId, null, 2) + '\n')
console.log(`Saved ${Object.keys(byId).length} English definitions to ${path.relative(root, outputPath)}`)
