import Papa from 'papaparse'
import { supabase } from './supabase'

/** Loads full row data for a saved dataset record — from Supabase Storage (JSON for synthetic
 * datasets, CSV for uploads), falling back to the in-session cache for the most recent dataset. */
export async function loadDatasetRows(datasetRow) {
  const cached = sessionStorage.getItem('fedshield:lastDataset')
  if (cached) {
    try {
      const parsed = JSON.parse(cached)
      if (parsed?.rows?.length) return parsed
    } catch { /* fall through to storage fetch */ }
  }
  if (!datasetRow.storage_path) throw new Error('No stored data available for this dataset — re-upload or regenerate it.')
  const { data, error } = await supabase.storage.from('datasets').download(datasetRow.storage_path)
  if (error) throw error
  const text = await data.text()
  if (datasetRow.storage_path.endsWith('.json')) {
    const parsed = JSON.parse(text)
    return { cols: parsed.cols, rows: parsed.rows, labelCol: parsed.labelCol }
  }
  const parsedCsv = Papa.parse(text, { header: true, dynamicTyping: true, skipEmptyLines: true })
  return { cols: parsedCsv.meta.fields, rows: parsedCsv.data, labelCol: datasetRow.label_col }
}

/** Generates a synthetic binary-classification dataset (two Gaussian blobs + noise) so the
 * platform is fully usable without an external CSV. Mirrors what Day 2 of the plan calls for. */
export function generateSyntheticDataset(nRows = 600, nFeatures = 5, seed = 42) {
  let s = seed
  const rand = () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
  const gauss = () => {
    const u1 = Math.max(rand(), 1e-6)
    const u2 = rand()
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }
  const cols = Array.from({ length: nFeatures }, (_, i) => `feature_${i + 1}`)
  const rows = []
  for (let i = 0; i < nRows; i++) {
    const label = i % 2
    const row = {}
    cols.forEach((c, j) => {
      const mean = label === 1 ? 1.8 + j * 0.2 : -1.8 - j * 0.15
      row[c] = Number((mean + gauss() * 0.7).toFixed(4))
    })
    row.label = label
    rows.push(row)
  }
  return { cols: [...cols, 'label'], rows, labelCol: 'label' }
}

export function parseCsvFile(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      dynamicTyping: true,
      skipEmptyLines: true,
      complete: (res) => resolve({ cols: res.meta.fields, rows: res.data }),
      error: reject,
    })
  })
}

export function profileColumns(cols, rows) {
  return cols.map((c) => {
    const vals = rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined && v !== '')
    const numeric = vals.every((v) => typeof v === 'number' && !Number.isNaN(v))
    const missing = rows.length - vals.length
    const unique = new Set(vals).size
    return {
      name: c,
      dtype: numeric ? 'numeric' : 'categorical',
      missingPct: rows.length ? +((missing / rows.length) * 100).toFixed(1) : 0,
      unique,
    }
  })
}

/** Min-max normalization, from scratch. Returns normalized rows + the fit params for reuse at inference. */
export function minMaxNormalize(rows, featureCols) {
  const stats = {}
  featureCols.forEach((c) => {
    const vals = rows.map((r) => Number(r[c])).filter((v) => !Number.isNaN(v))
    stats[c] = { min: Math.min(...vals), max: Math.max(...vals) }
  })
  const norm = rows.map((r) => {
    const out = { ...r }
    featureCols.forEach((c) => {
      const { min, max } = stats[c]
      const range = max - min || 1
      out[c] = (Number(r[c]) - min) / range
    })
    return out
  })
  return { rows: norm, stats }
}

export function applyMinMax(row, featureCols, stats) {
  const out = {}
  featureCols.forEach((c) => {
    const { min, max } = stats[c]
    const range = max - min || 1
    out[c] = (Number(row[c]) - min) / range
  })
  return out
}

/** Stratified train/val/test split (60/20/20) for a binary label column. */
export function stratifiedSplit(rows, labelCol, seed = 7) {
  let s = seed
  const rand = () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
  const byClass = {}
  rows.forEach((r) => {
    const k = String(r[labelCol])
    byClass[k] = byClass[k] || []
    byClass[k].push(r)
  })
  const train = [], val = [], test = []
  Object.values(byClass).forEach((group) => {
    const shuffled = [...group].sort(() => rand() - 0.5)
    const nTrain = Math.floor(shuffled.length * 0.6)
    const nVal = Math.floor(shuffled.length * 0.2)
    train.push(...shuffled.slice(0, nTrain))
    val.push(...shuffled.slice(nTrain, nTrain + nVal))
    test.push(...shuffled.slice(nTrain + nVal))
  })
  return { train, val, test }
}

/** Partitions the training rows across N simulated FL clients — IID (shuffled, even split)
 * or non-IID (sorted by label so each client sees a skewed class distribution). */
export function partitionClients(rows, labelCol, nClients, iid = true, seed = 3) {
  let s = seed
  const rand = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
  const data = iid ? [...rows].sort(() => rand() - 0.5) : [...rows].sort((a, b) => a[labelCol] - b[labelCol])
  const clients = Array.from({ length: nClients }, () => [])
  data.forEach((r, i) => clients[i % nClients].push(r))
  return clients
}
