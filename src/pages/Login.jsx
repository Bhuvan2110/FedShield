import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export default function Login() {
  const { signIn, signUp } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError(''); setNotice(''); setLoading(true)
    try {
      if (mode === 'signin') {
        await signIn(email, password)
        navigate('/')
      } else {
        await signUp(email, password)
        setNotice('Account created. If email confirmation is enabled on this project, check your inbox — otherwise sign in now.')
        setMode('signin')
      }
    } catch (err) {
      setError(err.message || 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-grid bg-grid relative overflow-hidden">
      <div className="absolute inset-0 pointer-events-none opacity-40" style={{ backgroundImage: 'radial-gradient(ellipse 700px 400px at 50% 0%, rgba(108,124,255,0.15), transparent 60%)' }} />
      <div className="w-full max-w-md relative">
        <div className="flex items-center gap-2.5 justify-center mb-8">
          <div className="h-10 w-10 rounded-xl bg-signal-500/15 border border-signal-500/30 flex items-center justify-center text-signal-400 font-display font-bold text-lg">λ</div>
          <div className="text-left">
            <div className="font-display font-semibold text-lg text-mist-100 leading-tight">FedShield</div>
            <div className="text-[10px] uppercase tracking-wider text-mist-500">Privacy-Preserving FL Platform</div>
          </div>
        </div>

        <div className="panel panel-glow p-7">
          <h1 className="text-xl font-semibold mb-1">{mode === 'signin' ? 'Sign in' : 'Create account'}</h1>
          <p className="text-sm text-mist-500 mb-6">
            {mode === 'signin' ? 'Access your encrypted research workspace.' : 'Every session key is generated client-side and never leaves your browser in the clear.'}
          </p>
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="label block mb-1.5">Email</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@institution.edu" />
            </div>
            <div>
              <label className="label block mb-1.5">Password</label>
              <input className="input" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            {error && <div className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">{error}</div>}
            {notice && <div className="text-sm text-cipher-400 bg-cipher-500/10 border border-cipher-500/20 rounded-xl px-3 py-2">{notice}</div>}
            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading ? 'Working…' : mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </form>
          <div className="mt-5 text-center text-sm text-mist-500">
            {mode === 'signin' ? (
              <>New here? <button onClick={() => setMode('signup')} className="text-signal-400 hover:text-signal-300">Create an account</button></>
            ) : (
              <>Already have an account? <button onClick={() => setMode('signin')} className="text-signal-400 hover:text-signal-300">Sign in</button></>
            )}
          </div>
        </div>
        <p className="text-center text-xs text-mist-700 mt-6 font-mono">TLS in transit · AES-256-GCM at rest · RLS-isolated by user</p>
      </div>
    </div>
  )
}
