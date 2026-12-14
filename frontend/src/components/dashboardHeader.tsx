'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useIdentity } from './session'
import { api } from '@/services/api'

export default function DashboardHeader() {
    const session = useIdentity()
    const router = useRouter()
    const [error, setError] = useState('')
    async function logout() {
        try {
            await api('/auth/logout', 'POST')
            router.replace('/')
        } catch (failure) {
            setError((failure as Error).message)
        }
    }
    return <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 bg-[#111c2e] px-6 py-4 text-gray-100">
        <h1 className="text-2xl font-semibold">{session.company?.name ?? 'NetoMeters'}</h1>
        <div className="flex items-center gap-3">
            <i aria-hidden="true" className="bx bx-user" />
            <span>{session.user.name}</span>
            <button type="button" onClick={logout} className="text-red-300"><i className="bx bx-log-out" /> Cerrar sesión</button>
            {error && <span role="alert">{error}</span>}
        </div>
    </header>
}
