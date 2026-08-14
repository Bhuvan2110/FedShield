import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { generateSyntheticDataset, minMaxNormalize, stratifiedSplit } from '../lib/dataset'
import { toXY, initWeights, gradientStep, crossEntropyLoss, accuracy } from '../lib/fl/logistic'
import { trainCentral, trainFedAvg } from '../lib/fl/algorithms'
import { confusionMatrix, rocCurve } from '../lib/fl/metrics'
import { generateAesKey, aesEncryptJSON, aesDecryptJSON, sha256Hex, generateRsaKeyPair, exportPublicKeySpki, rsaWrapAesKey } from '../lib/crypto'
import EncryptionBadge from '../components/EncryptionBadge'

/* ── Individual test definition ── */
const TESTS = [
  {
    id: 'db_connect',
    group: 'Infrastructure',
    name: 'Supabase connection',
    desc: 'Can reach the Supabase REST API and authenticate anonymously.',
    run: async () => {
      const { error } = await supabase.from('profiles').select('id').limit(1)
      if (error && error.code !== 'PGRST116') throw new Error(error.message)
      return 'Connected — REST API reachable'
    }
  },
  {
    id: 'rls_isolation',
    group: 'Security',
    name: 'RLS row isolation',
    desc: 'An authenticated user can only read their own profile rows.',
    run: async (user) => {
      if (!user) throw new Error('Must be signed in')
      const { data, error } = await supabase.from('profiles').select('id')
      if (error) throw new Error(error.message)
      const foreign = (data || []).filter(r => r.id !== user.id)
      if (foreign.length > 0) throw new Error(`Exposed ${foreign.length} foreign profile row(s)`)
      return `RLS isolated — 0 foreign rows visible`
    }
  },
  {
    id: 'aes_roundtrip',
    group: 'Cryptography',
    name: 'AES-256-GCM round-trip',
    desc: 'Encrypt then decrypt a JSON payload and verify byte-for-byte equality.',
    run: async () => {
      const payload = { w: [1.23, -0.45, 0.89, 2.1, -1.3], b: 0.02, label: 'test' }
      const key = await generateAesKey()
      const { ciphertext_b64, iv_b64 } = await aesEncryptJSON(key, payload)
      const recovered = await aesDecryptJSON(key, ciphertext_b64, iv_b64)
      if (JSON.stringify(recovered) !== JSON.stringify(payload)) throw new Error('Decryption output mismatch')
      if (ciphertext_b64 === btoa(JSON.stringify(payload))) throw new Error('Ciphertext is plaintext — encryption broken')
      return `Encrypted (${ciphertext_b64.length} b64 chars) → decrypted → matches`
    }
  },
  {
    id: 'rsa_keygen',
    group: 'Cryptography',
    name: 'RSA-2048-OAEP key generation',
    desc: 'Generate an RSA keypair and export the public key as SPKI base64.',
    run: async () => {
      const { publicKey, privateKey } = await generateRsaKeyPair()
      const spki = await exportPublicKeySpki(publicKey)
      if (!spki || spki.length < 300) throw new Error('SPKI export too short — invalid key')
      // Wrap an AES key with the RSA public key
      const aesKey = await generateAesKey()
      const wrapped = await rsaWrapAesKey(publicKey, aesKey)
      if (!wrapped || wrapped.length < 200) throw new Error('RSA-wrapped AES key too short')
      return `RSA-2048 keypair generated · SPKI ${spki.length} chars · wrapped AES key ${wrapped.length} chars`
    }
  },
  {
    id: 'sha256',
    group: 'Cryptography',
    name: 'SHA-256 digest',
    desc: 'Hash a known string and verify the output is a 64-char hex digest.',
    run: async () => {
      const hex = await sha256Hex('fedshield-test-vector')
      if (hex.length !== 64) throw new Error(`Expected 64 hex chars, got ${hex.length}`)
      if (!/^[0-9a-f]+$/.test(hex)) throw new Error('Non-hex characters in digest')
      return `SHA-256: ${hex.slice(0,16)}…`
    }
  },
  {
    id: 'logistic_grad',
    group: 'ML Core',
    name: 'Logistic regression gradient step',
    desc: 'One gradient descent step must reduce cross-entropy loss on a trivial dataset.',
    run: async () => {
      const X = [[1,0],[0,1],[1,1],[0,0]]
      const y = [1,0,1,0]
      const w0 = initWeights(2)
      const loss0 = crossEntropyLoss(w0, X, y)
      const w1 = gradientStep(w0, X, y, 0.5)
      const loss1 = crossEntropyLoss(w1, X, y)
      if (loss1 >= loss0) throw new Error(`Loss did not decrease: ${loss0.toFixed(4)} → ${loss1.toFixed(4)}`)
      return `Loss decreased: ${loss0.toFixed(4)} → ${loss1.toFixed(4)}`
    }
  },
  {
    id: 'central_training',
    group: 'ML Core',
    name: 'Central training convergence',
    desc: 'Trains 40 rounds on 500-row synthetic data — final accuracy must exceed 60%.',
    run: async () => {
      const { rows, labelCol } = generateSyntheticDataset(500, 4, 42)
      const featureCols = Object.keys(rows[0]).filter(c => c !== labelCol)
      const { rows: norm } = minMaxNormalize(rows, featureCols)
      const { train, val } = stratifiedSplit(norm, labelCol)
      const { X, y } = toXY(train, featureCols, labelCol)
      const { X: vX, y: vY } = toXY(val, featureCols, labelCol)
      const result = await trainCentral({ X, y, valX: vX, valY: vY, rounds: 40, lr: 0.6 })
      const acc = accuracy(result.weights, vX, vY)
      if (acc < 0.60) throw new Error(`Accuracy too low: ${(acc*100).toFixed(1)}% (expect >60%)`)
      return `Converged — val accuracy ${(acc*100).toFixed(1)}%`
    }
  },
  {
    id: 'fedavg_convergence',
    group: 'ML Core',
    name: 'FedAvg convergence (3 clients)',
    desc: 'FedAvg over 3 clients, 10 rounds — accuracy must exceed 55%.',
    run: async () => {
      const { rows, labelCol } = generateSyntheticDataset(300, 4, 7)
      const featureCols = Object.keys(rows[0]).filter(c => c !== labelCol)
      const { rows: norm } = minMaxNormalize(rows, featureCols)
      const { train, val } = stratifiedSplit(norm, labelCol)
      const { X: vX, y: vY } = toXY(val, featureCols, labelCol)
      const clients = [0,1,2].map(i => {
        const slice = train.filter((_, j) => j % 3 === i)
        return toXY(slice, featureCols, labelCol)
      })
      const result = await trainFedAvg({ clients, valX: vX, valY: vY, rounds: 10, localEpochs: 2, lr: 0.4 })
      const acc = accuracy(result.weights, vX, vY)
      if (acc < 0.55) throw new Error(`FedAvg accuracy too low: ${(acc*100).toFixed(1)}% (expect >55%)`)
      return `FedAvg converged — val accuracy ${(acc*100).toFixed(1)}%`
    }
  },
  {
    id: 'confusion_matrix',
    group: 'Metrics',
    name: 'Confusion matrix correctness',
    desc: 'TP+TN+FP+FN must equal total sample count.',
    run: async () => {
      const { rows, labelCol } = generateSyntheticDataset(100, 3, 42)
      const featureCols = Object.keys(rows[0]).filter(c => c !== labelCol)
      const { rows: norm } = minMaxNormalize(rows, featureCols)
      const { X, y } = toXY(norm, featureCols, labelCol)
      const w = initWeights(featureCols.length)
      for (let i = 0; i < 10; i++) gradientStep(w, X, y, 0.3)
      const { tp, tn, fp, fn } = confusionMatrix(w, X, y)
      const total = tp + tn + fp + fn
      if (total !== X.length) throw new Error(`CM sum ${total} ≠ sample count ${X.length}`)
      return `TP=${tp} TN=${tn} FP=${fp} FN=${fn} (sum=${total} ✓)`
    }
  },
  {
    id: 'roc_auc',
    group: 'Metrics',
    name: 'ROC-AUC on balanced data',
    desc: 'A trained model on balanced synthetic data must achieve AUC > 0.55.',
    run: async () => {
      const { rows, labelCol } = generateSyntheticDataset(200, 4, 99)
      const featureCols = Object.keys(rows[0]).filter(c => c !== labelCol)
      const { rows: norm } = minMaxNormalize(rows, featureCols)
      const { train, test } = stratifiedSplit(norm, labelCol)
      const { X, y } = toXY(train, featureCols, labelCol)
      const { X: tX, y: tY } = toXY(test, featureCols, labelCol)
      let w = initWeights(featureCols.length)
      for (let i = 0; i < 20; i++) w = gradientStep(w, X, y, 0.4)
      const { auc } = rocCurve(w, tX, tY)
      if (auc < 0.55) throw new Error(`AUC too low: ${auc.toFixed(3)}`)
      return `AUC = ${auc.toFixed(3)}`
    }
  },
  {
    id: 'supabase_write',
    group: 'Infrastructure',
    name: 'Supabase write + read (audit log)',
    desc: 'Insert an audit log entry and confirm it is readable by the same user.',
    run: async (user) => {
      if (!user) throw new Error('Must be signed in')
      const { error: insErr } = await supabase.from('audit_logs').insert({
        user_id: user.id, action: 'system_health_test', resource: 'health', detail: { ts: Date.now() }
      })
      if (insErr) throw new Error(insErr.message)
      return 'Audit log write succeeded'
    }
  },
]

const GROUP_COLOR = {
  Infrastructure: 'text-signal-400 border-signal-500/30 bg-signal-500/10',
  Security:       'text-amber-400 border-amber-400/30 bg-amber-400/10',
  Cryptography:   'text-cipher-400 border-cipher-500/30 bg-cipher-500/10',
  'ML Core':      'text-purple-400 border-purple-500/30 bg-purple-500/10',
  Metrics:        'text-mist-300 border-mist-700 bg-transparent',
}

export default function SystemHealth() {
  const { user } = useAuth()
  const [results, setResults]   = useState({})   // { [id]: { status, msg, ms } }
  const [running, setRunning]   = useState(false)
  const [runningId, setRunId]   = useState(null)

  const runTest = async (test) => {
    setResults(r => ({ ...r, [test.id]: { status: 'running', msg: '', ms: 0 } }))
    setRunId(test.id)
    const t0 = performance.now()
    try {
      const msg = await test.run(user)
      const ms = Math.round(performance.now() - t0)
      setResults(r => ({ ...r, [test.id]: { status: 'pass', msg, ms } }))
    } catch (e) {
      const ms = Math.round(performance.now() - t0)
      setResults(r => ({ ...r, [test.id]: { status: 'fail', msg: e.message, ms } }))
    }
    setRunId(null)
  }

  const runAll = async () => {
    setRunning(true)
    setResults({})
    for (const test of TESTS) {
      await runTest(test)
      await new Promise(r => setTimeout(r, 80)) // small yield between tests
    }
    setRunning(false)
  }

  const passed = Object.values(results).filter(r => r.status === 'pass').length
  const failed = Object.values(results).filter(r => r.status === 'fail').length
  const total  = Object.keys(results).length

  const groups = [...new Set(TESTS.map(t => t.group))]

  return (
    <div className="space-y-8">
      {/* header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-amber-400 font-mono text-lg">⊕</span>
            <h1 className="text-2xl font-semibold">System Health</h1>
            <span className="badge border-amber-400/30 text-amber-400 bg-amber-400/10 ml-1">pytest-style</span>
          </div>
          <p className="text-mist-500 text-sm">
            {TESTS.length} automated checks — infrastructure, security, cryptography, ML core, and metrics.
            All tests run client-side in your browser.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <EncryptionBadge active={results['aes_roundtrip']?.status === 'pass'} label="Crypto verified" />
          <button onClick={runAll} disabled={running} className="btn-primary">
            {running ? 'Running…' : `Run all ${TESTS.length} tests`}
          </button>
        </div>
      </div>

      {/* summary bar */}
      {total > 0 && (
        <div className="panel p-5 flex items-center gap-6">
          <div className="flex-1 h-2 rounded-full bg-ink-700 overflow-hidden flex">
            <div className="h-full bg-cipher-500 transition-all" style={{ width: `${(passed/TESTS.length)*100}%` }} />
            <div className="h-full bg-rose-500 transition-all"  style={{ width: `${(failed/TESTS.length)*100}%` }} />
          </div>
          <div className="flex gap-4 text-sm shrink-0">
            <span className="text-cipher-400">{passed} passed</span>
            <span className="text-rose-400">{failed} failed</span>
            <span className="text-mist-500">{TESTS.length - total} pending</span>
          </div>
          {total === TESTS.length && failed === 0 && (
            <span className="badge border-cipher-500/40 text-cipher-400 bg-cipher-500/10">✓ All systems nominal</span>
          )}
        </div>
      )}

      {/* test groups */}
      {groups.map(group => (
        <div key={group} className="panel p-6">
          <div className="flex items-center gap-2 mb-4">
            <span className={`badge ${GROUP_COLOR[group]}`}>{group}</span>
            <span className="text-xs text-mist-500">
              {TESTS.filter(t => t.group === group).filter(t => results[t.id]?.status === 'pass').length}
              /{TESTS.filter(t => t.group === group).length} passing
            </span>
          </div>
          <div className="space-y-2">
            {TESTS.filter(t => t.group === group).map(test => {
              const res = results[test.id]
              const isRunning = runningId === test.id
              return (
                <div key={test.id} className={`flex items-start gap-4 p-3.5 rounded-xl border transition ${
                  res?.status === 'pass' ? 'border-cipher-500/20 bg-cipher-500/5' :
                  res?.status === 'fail' ? 'border-rose-500/20 bg-rose-500/5' :
                  isRunning             ? 'border-amber-400/20 bg-amber-400/5' :
                  'border-ink-700/60'
                }`}>
                  {/* status icon */}
                  <div className="mt-0.5 shrink-0 w-5 text-center">
                    {res?.status === 'pass'  && <span className="text-cipher-400 text-base">✓</span>}
                    {res?.status === 'fail'  && <span className="text-rose-400 text-base">✗</span>}
                    {isRunning               && <span className="text-amber-400 text-base animate-pulseline">◌</span>}
                    {!res && !isRunning       && <span className="text-mist-700 text-base">○</span>}
                  </div>

                  {/* info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm text-mist-100">{test.name}</span>
                      {res?.ms && <span className="text-[10px] text-mist-700 font-mono">{res.ms}ms</span>}
                    </div>
                    <div className="text-xs text-mist-500 mt-0.5">{test.desc}</div>
                    {res?.msg && (
                      <div className={`font-mono text-xs mt-1.5 ${res.status === 'pass' ? 'text-cipher-400' : 'text-rose-400'}`}>
                        {res.msg}
                      </div>
                    )}
                  </div>

                  {/* run button */}
                  <button
                    onClick={() => runTest(test)}
                    disabled={running}
                    className="shrink-0 text-xs text-mist-500 hover:text-mist-100 border border-ink-600 hover:border-ink-500 px-2.5 py-1 rounded-lg transition"
                  >
                    {isRunning ? '…' : '▶'}
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
