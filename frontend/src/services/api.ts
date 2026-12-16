'use client'

import { useEffect, useState } from 'react'
import type { Resource } from './analysis'

export type Role = 'admin' | 'operator' | 'viewer' | 'superadmin'
export type User = { id: string; name: string; email: string; role: Role; active: boolean }
export type Company = { fleet_admin?: boolean; id: string; name: string; tax_id: string | null; contact: string; active: boolean; services: Resource[]; settings: Record<string, unknown> }
export type Identity = { user: User; company: Pick<Company, 'id' | 'name' | 'services'> | null }
export type Meter = {
    id: string; name: string; code: string; service: Resource; location: string
    status: string; state: 'active' | 'inactive' | 'disconnected' | 'error'
    installed_on: string; latitude: number | null; longitude: number | null
    last_seen: string | null; last_report_at: string | null; gas_status: number | null; gas_alarm: number | null; lastLecture: string; consumeToday: string; unit: string
    source?: string | null; options?: Record<string, unknown>
}
export type Reading = { id: number; timestamp: string; value: number; unit: string; measurement_type: string; metadata?: { protocol?: string; total_l?: number; purchase_l?: number; battery_v?: number; rssi?: number; status?: number; alarm?: number } }

export class ApiError extends Error {
    constructor(public status: number, message: string) {
        super(message)
    }
}

let refresh: Promise<boolean> | undefined

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const init = { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' as const }
    let response = await fetch(`/api${path}`, init)
    if (response.status === 401 && (!path.startsWith('/auth/') || path === '/auth/me')) {
        refresh ??= fetch('/api/auth/refresh', { method: 'POST' }).then((result) => result.ok)
            .finally(() => { refresh = undefined })
        if (await refresh) response = await fetch(`/api${path}`, init)
    }
    if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        const detail = payload.detail
        throw new ApiError(response.status, typeof detail === 'string' ? detail
            : Array.isArray(detail) ? detail.map((item) => item.msg).join('. ') : 'No se pudo completar la solicitud.')
    }
    return response.status === 204 ? undefined as T : response.json()
}

export function useApi<T>(path: string | null, refreshMs = 0) {
    const [revision, setRevision] = useState(0)
    const [result, setResult] = useState<{ path: string; revision: number; data?: T; error?: Error }>()
    useEffect(() => {
        if (!path) return
        let current = true
        let busy = false, pending = false
        async function load(query: string) {
            if (busy) { pending = true; return }
            busy = true
            try {
                const data = await api<T>(query)
                if (current) setResult({ path: query, revision, data })
            } catch (error) {
                if (current) setResult({ path: query, revision, error: error as Error })
            } finally {
                busy = false
                if (current && pending) { pending = false; void load(query) }
            }
        }
        void load(path)
        const timer = refreshMs ? window.setInterval(() => void load(path), refreshMs) : undefined
        const update = () => { void load(path!) }
        const live = ['/meters', '/dashboard', '/readings', '/analysis', '/alerts', '/reports/activity'].includes(path.split('?')[0])
        if (live) window.addEventListener('nm-change', update)
        return () => {
            current = false
            window.clearInterval(timer)
            window.removeEventListener('nm-change', update)
        }
    }, [path, revision, refreshMs])
    const match = path && result?.path === path
    return { data: match ? result.data : undefined, error: match && result.revision === revision ? result.error : undefined,
        loading: Boolean(path && (!match || result.revision !== revision)), reload: () => setRevision((value) => value + 1) }
}
