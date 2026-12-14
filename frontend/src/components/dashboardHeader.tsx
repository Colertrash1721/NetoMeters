'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useIdentity } from './session'
import { api } from '@/services/api'

export default function DashboardHeader() {
    const session = useIdentity()
    const router = useRouter()
    const [error, setError] = useState('')
    const [live, setLive] = useState(false)
    const company = session.company?.id
    useEffect(() => {
        if (!company) return
        let retry = 0, timer = 0, stopped = false
        let stream: EventSource
        function update() {
            if (!timer) timer = window.setTimeout(() => {
                timer = 0
                window.dispatchEvent(new Event('nm-change'))
            }, 200)
        }
        function connect() {
            if (stopped) return
            stream = new EventSource('/api/live')
            stream.onmessage = () => { setLive(true); update() }
            stream.onerror = () => {
                stream.close()
                setLive(false)
                retry = window.setTimeout(connect, 3000)
            }
        }
        connect()
        window.addEventListener('focus', update)
        return () => {
            stopped = true
            stream?.close()
            window.clearTimeout(retry)
            window.clearTimeout(timer)
            window.removeEventListener('focus', update)
        }
    }, [company])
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
        {company && <span role="status" title="Conexión con el servidor" className={live ? 'text-sm text-emerald-300' : 'text-sm text-amber-300'}>
            {live ? '● En vivo' : '○ Conectando…'}
        </span>}
        <div className="flex items-center gap-3">
            <i aria-hidden="true" className="bx bx-user" />
            <span>{session.user.name}</span>
            <button type="button" onClick={logout} className="text-red-300"><i className="bx bx-log-out" /> Cerrar sesión</button>
            {error && <span role="alert">{error}</span>}
        </div>
    </header>
}
