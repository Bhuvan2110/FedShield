# FedShield — Privacy-Preserving Federated Learning Platform

> Research-grade full-stack FL platform. All algorithms from mathematical first principles — zero ML libraries.

## Live Demo
Deploy URL: Add after Vercel deployment
Super Admin: sbhuvan847@gmail.com (auto-promoted on signup)

## Features
- 5 FL algorithms from scratch: Central, FedAvg, FedProx, SCAFFOLD, DP-SGD
- Real AES-256-GCM encryption via Web Crypto API (no simulation)
- Supabase backend: 9 tables, RLS on all, per-user storage
- 10 pages: Dashboard, Datasets, Train, Compare, Predict, Run History, Monitor, System Health, Audit, Login
- MLflow-style Run History, Prometheus-style Monitor, 11-test System Health checker

## Setup
1. npm install
2. Create .env with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
3. npm run dev

## Deploy to Vercel
1. Push to GitHub
2. vercel.com/new → import repo
3. Add env vars: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
4. Deploy — vercel.json handles SPA routing

## Tech Stack
React 19, Vite 8, Tailwind CSS 3, Recharts, PapaParse, Supabase, Web Crypto API, Vercel
