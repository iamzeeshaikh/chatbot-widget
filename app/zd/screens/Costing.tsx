'use client'

// ZeeDesk: Costing. What each order cost to make, in rupees, and where it is:
// in production, shipped with its tracking number, or delivered. The orders
// show what was made, never what it sold for: no order value, payment or
// profit reaches this screen, so it can be handed to whoever knows the costs.
//
//   GET  /api/costing            the team's own direct orders, without any money
//   POST /api/costing            { saleId, costs[] }  replace that order's cost lines
//   POST /api/costing/shipping   { saleId, production, tracking }
//
// The server decides who may open it (the team's admins, plus anyone the owner
// names for costing) and lists only this team's own orders. The sheet (month
// tabs, filters, the cost typed in the row, breakdown and shipping under it)
// is the same one the ZeeOps /costing page shows: app/costing/CostingSheet.tsx.

import { CostingSheet } from '@/app/costing/CostingSheet'
import { LeadLink, PageHead, type ZdScreenProps } from '../ui'

export default function Costing({ openLead }: ZdScreenProps) {
  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-[#f8f9f9]">
      <PageHead title="Costing" sub="What each order cost to make, in rupees. Type the cost in the row and press Enter; shipping status and tracking open under each order." />
      <CostingSheet desk leadLink={(item, label) => (
        <LeadLink id={item.leadId ?? ''} openLead={openLead} className="hover:underline" label={`Open the lead of ${item.customer || 'this order'}`}>{label}</LeadLink>
      )} />
    </main>
  )
}
