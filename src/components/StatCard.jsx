export default function StatCard({ label, value, sub, accent = 'signal' }) {
  const accentMap = {
    signal: 'text-signal-400',
    cipher: 'text-cipher-400',
    amber: 'text-amber-400',
  }
  return (
    <div className="panel p-5">
      <div className="label">{label}</div>
      <div className={`font-display text-2xl font-semibold mt-1.5 ${accentMap[accent] || accentMap.signal}`}>{value}</div>
      {sub && <div className="text-xs text-mist-500 mt-1">{sub}</div>}
    </div>
  )
}
