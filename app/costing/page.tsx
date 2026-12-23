'use client'
// Costing — the production cost of each sale, entered by whoever knows it
// (lib/costing.ts). The orders show what was made, never what it sold for.
// The sheet itself (month tabs, filters, quick entry, breakdown, shipping) is
// app/costing/CostingSheet.tsx, which ZeeDesk's Costing screen shows as well.
import { useEffect } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { CostingSheet } from './CostingSheet'

export default function CostingPage() {
  useEffect(() => {
    try { document.documentElement.classList.toggle('dark', localStorage.getItem('zee-dash-theme') === 'dark') } catch { /* ignore */ }
  }, [])

  return (
    <main className="min-h-screen bg-gray-100">
      <header className="bg-white">
        <div className="max-w-[1400px] mx-auto px-4 pt-2.5 flex items-center gap-3 flex-wrap">
          <Link href="/" aria-label="Back" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"><ArrowLeft size={16} aria-hidden /></Link>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-gray-900">Costing</h1>
            <p className="text-xs text-gray-500">What each order cost to make, in rupees. Type the cost in the row and press Enter. Sale prices are never shown here.</p>
          </div>
        </div>
      </header>
      <CostingSheet />
    </main>
  )
}
