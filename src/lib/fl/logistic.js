// Logistic regression implemented from mathematical first principles.
// No ML libraries — sigmoid, cross-entropy loss, and gradient descent are hand-rolled.

export function sigmoid(z) {
  if (z >= 0) {
    const e = Math.exp(-z)
    return 1 / (1 + e)
  }
  const e = Math.exp(z)
  return e / (1 + e)
}

export function initWeights(nFeatures) {
  return { w: new Array(nFeatures).fill(0), b: 0 }
}

export function dot(w, x) {
  let s = 0
  for (let i = 0; i < w.length; i++) s += w[i] * x[i]
  return s
}

export function predictProba(weights, x) {
  return sigmoid(dot(weights.w, x) + weights.b)
}

export function crossEntropyLoss(weights, X, y) {
  const n = X.length
  let loss = 0
  for (let i = 0; i < n; i++) {
    const p = Math.min(Math.max(predictProba(weights, X[i]), 1e-9), 1 - 1e-9)
    loss += -(y[i] * Math.log(p) + (1 - y[i]) * Math.log(1 - p))
  }
  return loss / n
}

export function accuracy(weights, X, y) {
  let correct = 0
  for (let i = 0; i < X.length; i++) {
    const pred = predictProba(weights, X[i]) >= 0.5 ? 1 : 0
    if (pred === y[i]) correct++
  }
  return X.length ? correct / X.length : 0
}

/** One epoch of full-batch gradient descent. Returns updated weights and per-example gradients
 * (needed for DP-SGD clipping and SCAFFOLD control variates). */
export function gradientStep(weights, X, y, lr, l2 = 0, extraGrad = null) {
  const n = X.length
  const nF = weights.w.length
  const gradW = new Array(nF).fill(0)
  let gradB = 0
  for (let i = 0; i < n; i++) {
    const p = predictProba(weights, X[i])
    const err = p - y[i]
    for (let j = 0; j < nF; j++) gradW[j] += err * X[i][j]
    gradB += err
  }
  const w = weights.w.map((wj, j) => wj - lr * (gradW[j] / n + l2 * wj + (extraGrad ? extraGrad[j] : 0)))
  const b = weights.b - lr * (gradB / n)
  return { w, b }
}

export function cloneWeights(w) {
  return { w: [...w.w], b: w.b }
}

export function averageWeights(weightsList, sampleCounts) {
  const total = sampleCounts.reduce((a, b) => a + b, 0)
  const nF = weightsList[0].w.length
  const w = new Array(nF).fill(0)
  let b = 0
  weightsList.forEach((wt, i) => {
    const frac = sampleCounts[i] / total
    for (let j = 0; j < nF; j++) w[j] += wt.w[j] * frac
    b += wt.b * frac
  })
  return { w, b }
}

export function toXY(rows, featureCols, labelCol) {
  const X = rows.map((r) => featureCols.map((c) => Number(r[c])))
  const y = rows.map((r) => Number(r[labelCol]))
  return { X, y }
}
