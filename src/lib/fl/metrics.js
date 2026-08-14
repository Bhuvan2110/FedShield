import { predictProba } from './logistic'

export function confusionMatrix(weights, X, y, threshold = 0.5) {
  let tp = 0, tn = 0, fp = 0, fn = 0
  for (let i = 0; i < X.length; i++) {
    const pred = predictProba(weights, X[i]) >= threshold ? 1 : 0
    if (pred === 1 && y[i] === 1) tp++
    else if (pred === 0 && y[i] === 0) tn++
    else if (pred === 1 && y[i] === 0) fp++
    else fn++
  }
  return { tp, tn, fp, fn }
}

export function classificationReport(weights, X, y, threshold = 0.5) {
  const { tp, tn, fp, fn } = confusionMatrix(weights, X, y, threshold)
  const precision = tp + fp ? tp / (tp + fp) : 0
  const recall = tp + fn ? tp / (tp + fn) : 0
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0
  const acc = (tp + tn) / (X.length || 1)
  return { tp, tn, fp, fn, precision, recall, f1, accuracy: acc }
}

/** ROC curve + AUC via trapezoidal rule, computed from scratch over a swept threshold grid. */
export function rocCurve(weights, X, y, steps = 50) {
  const points = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const { tp, tn, fp, fn } = confusionMatrix(weights, X, y, t)
    const tpr = tp + fn ? tp / (tp + fn) : 0
    const fpr = fp + tn ? fp / (fp + tn) : 0
    points.push({ threshold: t, tpr, fpr })
  }
  points.sort((a, b) => a.fpr - b.fpr)
  let auc = 0
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].fpr - points[i - 1].fpr
    const avgY = (points[i].tpr + points[i - 1].tpr) / 2
    auc += dx * avgY
  }
  return { points, auc }
}

/** Feature importance via |weight| magnitude on min-max normalized features (comparable scale). */
export function featureImportance(weights, featureNames) {
  const abs = weights.w.map(Math.abs)
  const total = abs.reduce((a, b) => a + b, 0) || 1
  return featureNames
    .map((name, i) => ({ name, importance: abs[i] / total, weight: weights.w[i] }))
    .sort((a, b) => b.importance - a.importance)
}

/** Platt scaling calibration (from scratch, 1D logistic regression fit on the model's raw scores). */
export function plattScale(rawScores, labels, iters = 300, lr = 0.1) {
  let A = 0, B = 0
  const n = rawScores.length
  for (let it = 0; it < iters; it++) {
    let gA = 0, gB = 0
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(A * rawScores[i] + B))
      const err = p - labels[i]
      gA += err * rawScores[i]
      gB += err
    }
    A -= lr * (gA / n)
    B -= lr * (gB / n)
  }
  return { A, B, calibrate: (score) => 1 / (1 + Math.exp(A * score + B)) }
}
