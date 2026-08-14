import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export function ProtectedRoute({ children }) {
  const { session } = useAuth()
  if (session === undefined) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-950">
        <div className="text-mist-500 text-sm font-mono animate-pulseline">decrypting session…</div>
      </div>
    )
  }
  if (session === null) return <Navigate to="/login" replace />
  return children
}

export function AdminRoute({ children }) {
  const { isAdmin, profileLoading } = useAuth()
  if (profileLoading) return null
  if (!isAdmin) return <Navigate to="/" replace />
  return children
}
