export default function EncryptionBadge({ active = true, label = 'AES-256-GCM' }) {
  return (
    <span className={`badge ${active ? 'border-cipher-500/40 text-cipher-400 bg-cipher-500/10' : 'border-mist-700 text-mist-500 bg-transparent'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-cipher-400 animate-pulseline' : 'bg-mist-700'}`} />
      {active ? `${label} active` : 'not encrypted'}
    </span>
  )
}
