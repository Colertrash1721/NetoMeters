'use client'

import { createContext, useContext } from 'react'
import type { Identity } from '@/services/api'

export const SessionContext = createContext<(Identity & { refreshIdentity: () => void }) | null>(null)
export function useIdentity() {
    const context = useContext(SessionContext)
    if (!context) throw new Error('Sesión requerida')
    return context
}

export function RequestStatus({ loading, error }: { loading?: boolean; error?: Error }) {
    return <p role={error ? 'alert' : 'status'} className="p-4 text-sm text-slate-300">
        {error?.message ?? (loading ? 'Cargando…' : 'Sin datos disponibles.')}
    </p>
}
