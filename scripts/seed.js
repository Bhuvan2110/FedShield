/**
 * FedShield — Seed Script
 * Usage: SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/seed.js
 */
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://npyzqcjezsbtgiewzfaw.supabase.co'
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SERVICE_KEY) {
  console.error('ERROR: Set SUPABASE_SERVICE_ROLE_KEY env var (service_role key from Supabase dashboard)')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
})

const DEMO_USERS = [
  { email: 'sbhuvan847@gmail.com', password: 'FedShield@2024', role: 'super_admin' },
  { email: 'admin@fedshield.dev',  password: 'Admin@2024',     role: 'admin'       },
  { email: 'user@fedshield.dev',   password: 'User@2024',      role: 'user'        },
]

async function seed() {
  console.log('\n FedShield Seed Script\n')
  for (const u of DEMO_USERS) {
    const { data, error } = await supabase.auth.admin.createUser({
      email: u.email, password: u.password, email_confirm: true,
    })
    if (error && !error.message.includes('already registered')) {
      console.error(`FAIL ${u.email}: ${error.message}`); continue
    }
    const userId = data?.user?.id
    if (!userId) { console.log(`SKIP ${u.email} (already exists)`); continue }
    const { error: pe } = await supabase.from('profiles').upsert({ id: userId, email: u.email, role: u.role })
    if (pe) console.error(`Profile fail ${u.email}: ${pe.message}`)
    else console.log(`OK  ${u.role.padEnd(12)} -> ${u.email}  pw: ${u.password}`)
  }
  console.log('\nDone.\n')
}
seed().catch(console.error)
