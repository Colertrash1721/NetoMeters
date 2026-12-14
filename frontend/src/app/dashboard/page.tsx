'use client'

import dynamic from 'next/dynamic'
import ConsumptionChart from '@/components/areaChart'
import Cards from '@/components/cards'
import { RequestStatus, useIdentity } from '@/components/session'
import { api, useApi, type Company, type Meter } from '@/services/api'
import { analysisPath, resources, type Analysis, type Resource } from '@/services/analysis'
import { useState } from 'react'

const Map = dynamic(() => import('@/components/OSM'), { ssr: false, loading: () => <RequestStatus loading /> })

function Platform() {
    const companies = useApi<Company[]>('/platform/companies')
    const [error, setError] = useState('')
    if (!companies.data) return <RequestStatus {...companies} />
    async function toggle(company: Company) {
        setError('')
        try {
            await api(`/platform/companies/${company.id}`, 'PATCH', { active: !company.active })
            companies.reload()
        } catch (failure) {
            setError((failure as Error).message)
        }
    }
    return <section className="grid content-start gap-4 overflow-auto bg-[#0b121d] p-6 text-slate-100">
        <h2 className="text-xl font-semibold">Empresas</h2>
        {error && <p role="alert">{error}</p>}
        {!companies.data.length && <p>No hay empresas registradas.</p>}
        {companies.data.map((company) => <div key={company.id} className="flex flex-wrap items-center justify-between gap-3 rounded bg-[#1a2537] p-4">
            <span>{company.name} · {company.contact} · {company.active ? 'Activa' : 'Inactiva'}</span>
            <button className="rounded bg-[#124b68] p-2" onClick={() => void toggle(company)}>{company.active ? 'Desactivar' : 'Reactivar'}</button>
        </div>)}
    </section>
}

function ServiceChart({ service }: { service: Resource }) {
    const result = useApi<Analysis>(analysisPath(service, 7), 30000)
    return <div className="flex h-44 flex-col gap-2 rounded-lg border border-gray-700 bg-[#1a2537] p-3">
        <p className="font-bold">{resources[service].label} ({resources[service].unit})</p>
        <div className="min-h-0 flex-1">{result.data ? <ConsumptionChart data={result.data.history} /> : <RequestStatus {...result} />}</div>
    </div>
}

function TenantDashboard({ services }: { services: Resource[] }) {
    const summary = useApi<{ meters: number; alerts: number; users: number; today: Record<Resource, number> }>('/dashboard', 30000)
    const meters = useApi<Meter[]>('/meters', 30000)
    if (!summary.data || !meters.data) return <RequestStatus loading={summary.loading || meters.loading} error={summary.error ?? meters.error} />
    const data = summary.data
    const markers = meters.data.flatMap((meter) => meter.latitude === null || meter.longitude === null ? [] : [{
        id: meter.code, position: [meter.latitude, meter.longitude] as [number, number],
        estado: meter.status, consumo: meter.consumeToday, alerta: meter.state !== 'active',
    }])
    return <div className="grid content-start gap-6 overflow-auto bg-[#0b121d] p-6 text-slate-100">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-4">
            <Cards title="Total medidores" value={String(data.meters)} icon="bx bx-bolt-circle" />
            <Cards title="Alarmas activas" value={String(data.alerts)} icon="bx bx-bell" />
            <Cards title="Usuarios activos" value={String(data.users)} icon="bx bx-user" />
            {services.map((service) => <Cards key={service} title={`${resources[service].label} hoy`}
                value={`${(data.today[service] ?? 0).toLocaleString('es-DO')} ${resources[service].unit}`} icon={`bx ${resources[service].icon}`} />)}
        </div>
        {!meters.data.length && <p className="rounded-lg bg-[#1a2537] p-4 text-slate-300">Aún no hay medidores registrados. Un administrador puede añadirlos en Configuración.</p>}
        <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
            <Map medidores={markers} />
            <section className="grid gap-4">{services.map((service) => <ServiceChart key={service} service={service} />)}</section>
        </div>
    </div>
}

export default function Dashboard() {
    const { company } = useIdentity()
    return company ? <TenantDashboard services={company.services} /> : <Platform />
}
