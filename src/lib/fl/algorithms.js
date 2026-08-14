import { initWeights, gradientStep, cloneWeights, averageWeights, dot, sigmoid, crossEntropyLoss, accuracy, predictProba } from './logistic'

/** Central training: one "client" trains on the full dataset — the non-federated baseline. */
export async function trainCentral({ X, y, valX, valY, rounds, lr, onRound }) {
  let weights = initWeights(X[0].length)
  const history = []
  for (let r = 1; r <= rounds; r++) {
    weights = gradientStep(weights, X, y, lr)
    const loss = crossEntropyLoss(weights, valX, valY)
    const acc = accuracy(weights, valX, valY)
    history.push({ round: r, loss, accuracy: acc })
    if (onRound) await onRound({ round: r, loss, accuracy: acc })
  }
  return { weights, history }
}

/** FedAvg: each client trains locally for `localEpochs`, server averages weights by sample count. */
export async function trainFedAvg({ clients, valX, valY, rounds, localEpochs, lr, onRound }) {
  const nF = clients[0].X[0].length
  let global = initWeights(nF)
  const history = []
  for (let r = 1; r <= rounds; r++) {
    const updated = [], counts = []
    for (const c of clients) {
      let local = cloneWeights(global)
      for (let e = 0; e < localEpochs; e++) local = gradientStep(local, c.X, c.y, lr)
      updated.push(local)
      counts.push(c.X.length)
    }
    global = averageWeights(updated, counts)
    const loss = crossEntropyLoss(global, valX, valY)
    const acc = accuracy(global, valX, valY)
    history.push({ round: r, loss, accuracy: acc })
    if (onRound) await onRound({ round: r, loss, accuracy: acc })
  }
  return { weights: global, history }
}

/** FedProx: adds a proximal term mu/2 * ||w_local - w_global||^2 to each client's local objective,
 * which pulls local updates back toward the global model — improves stability under non-IID data. */
export async function trainFedProx({ clients, valX, valY, rounds, localEpochs, lr, mu = 0.01, onRound }) {
  const nF = clients[0].X[0].length
  let global = initWeights(nF)
  const history = []
  for (let r = 1; r <= rounds; r++) {
    const updated = [], counts = []
    for (const c of clients) {
      let local = cloneWeights(global)
      for (let e = 0; e < localEpochs; e++) {
        const proxGrad = local.w.map((wj, j) => mu * (wj - global.w[j]))
        local = gradientStep(local, c.X, c.y, lr, 0, proxGrad)
      }
      updated.push(local)
      counts.push(c.X.length)
    }
    global = averageWeights(updated, counts)
    const loss = crossEntropyLoss(global, valX, valY)
    const acc = accuracy(global, valX, valY)
    history.push({ round: r, loss, accuracy: acc })
    if (onRound) await onRound({ round: r, loss, accuracy: acc })
  }
  return { weights: global, history }
}

/** SCAFFOLD: server + per-client control variates correct for client drift under non-IID data
 * (Karimireddy et al.). Uses "option II" control-variate update. */
export async function trainScaffold({ clients, valX, valY, rounds, localEpochs, lr, onRound }) {
  const nF = clients[0].X[0].length
  let global = initWeights(nF)
  let cGlobal = new Array(nF).fill(0)
  const cClients = clients.map(() => new Array(nF).fill(0))
  const history = []

  for (let r = 1; r <= rounds; r++) {
    const updated = [], counts = [], deltaC = []
    clients.forEach((c, i) => {
      let local = cloneWeights(global)
      const cLocal = cClients[i]
      for (let e = 0; e < localEpochs; e++) {
        const correction = cGlobal.map((cg, j) => cg - cLocal[j])
        local = gradientStep(local, c.X, c.y, lr, 0, correction.map((v) => -v))
      }
      const steps = localEpochs
      const newCLocal = cLocal.map((cl, j) => cl - cGlobal[j] + (global.w[j] - local.w[j]) / (steps * lr))
      deltaC.push(newCLocal.map((v, j) => v - cLocal[j]))
      cClients[i] = newCLocal
      updated.push(local)
      counts.push(c.X.length)
    })
    global = averageWeights(updated, counts)
    cGlobal = cGlobal.map((cg, j) => cg + deltaC.reduce((s, dc) => s + dc[j], 0) / clients.length)

    const loss = crossEntropyLoss(global, valX, valY)
    const acc = accuracy(global, valX, valY)
    history.push({ round: r, loss, accuracy: acc })
    if (onRound) await onRound({ round: r, loss, accuracy: acc })
  }
  return { weights: global, history }
}

function l2Norm(vec) { return Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) }

/** DP-SGD: per-example gradient clipping (L2 norm C) + Gaussian noise on the aggregated gradient,
 * with a per-round + cumulative privacy budget (epsilon, delta) tracked via an approximate
 * Gaussian-mechanism composition bound — a simplified stand-in for a full moments accountant,
 * suitable for demonstrating the privacy/utility trade-off rather than a certified guarantee. */
export async function trainDpSgd({ X, y, valX, valY, rounds, lr, clipNorm = 1.0, noiseMultiplier = 1.1, delta = 1e-5, onRound }) {
  const nF = X[0].length
  let weights = initWeights(nF)
  const history = []
  const privacy = []
  const n = X.length

  for (let r = 1; r <= rounds; r++) {
    const gradSum = new Array(nF).fill(0)
    let bSum = 0
    for (let i = 0; i < n; i++) {
      const p = predictProba(weights, X[i])
      const err = p - y[i]
      const g = X[i].map((xj) => err * xj)
      const norm = l2Norm(g) || 1e-9
      const clip = Math.min(1, clipNorm / norm)
      for (let j = 0; j < nF; j++) gradSum[j] += g[j] * clip
      bSum += err * Math.min(1, clipNorm / (Math.abs(err) || 1e-9))
    }
    // Gaussian noise calibrated to the clipping norm
    const noiseStd = noiseMultiplier * clipNorm
    const gaussianNoise = () => {
      const u1 = Math.max(Math.random(), 1e-9), u2 = Math.random()
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
    }
    const w = weights.w.map((wj, j) => wj - lr * ((gradSum[j] + gaussianNoise() * noiseStd) / n))
    const b = weights.b - lr * (bSum / n)
    weights = { w, b }

    const loss = crossEntropyLoss(weights, valX, valY)
    const acc = accuracy(weights, valX, valY)
    // Approximate Gaussian-mechanism epsilon per round, basic composition across rounds
    const epsRound = Math.sqrt(2 * Math.log(1.25 / delta)) / noiseMultiplier
    const epsCumulative = Math.sqrt(2 * r * Math.log(1 / delta)) / noiseMultiplier
    history.push({ round: r, loss, accuracy: acc })
    privacy.push({ round: r, epsilon: epsCumulative, delta })
    if (onRound) await onRound({ round: r, loss, accuracy: acc, epsilon: epsCumulative, delta })
  }
  return { weights, history, privacy }
}

export const ALGORITHMS = {
  central: { label: 'Central Training', needsClients: false, color: '#7C879A' },
  fedavg: { label: 'FedAvg', needsClients: true, color: '#6C7CFF' },
  fedprox: { label: 'FedProx', needsClients: true, color: '#4FE3C1' },
  scaffold: { label: 'SCAFFOLD', needsClients: true, color: '#F2A94E' },
  dpsgd: { label: 'FL + DP-SGD', needsClients: false, color: '#F0618C' },
}
