'use client'

import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
    Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import DashboardPanel from '@/components/dashboardPanel'
import { analysisPath, resources, type Analysis, type Resource } from '@/services/analysis'
import { api, useApi, type Meter } from '@/services/api'
import { RequestStatus, useIdentity } from './session'
import { createReportCsv, reportTypes, type ReportFilters, type ReportType } from '@/services/reports'

const numberFormat = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 1 })
const dateTimeFormat = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santo_Domingo' })
const dateFormat = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'America/Santo_Domingo' })
const colors = ['#00c9c1', '#168bd9', '#fbbf24']
const tooltipStyle = { background: '#0c213b', border: '1px solid #15365b', borderRadius: 8 }
const inputClass = 'min-w-0 rounded-md bg-[#0c213b] px-2 py-1.5 text-xs text-white [color-scheme:dark]'
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg border border-[#15365b] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50'

type ReportActivity = {
    id: string
    action: 'download' | 'schedule'
    filters: ReportFilters
    createdAt: string
    scheduledFor?: string
    status: 'pending' | 'ready' | 'downloaded' | 'unavailable'
}

function FilterCard({ title, icon, children }: { title: string; icon: string; children: ReactNode }) {
    return (
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-[#15365b] bg-[#07182e] p-3">
            <i aria-hidden="true" className={`bx ${icon} grid size-9 shrink-0 place-items-center rounded-lg bg-[#124b68] text-xl text-[#00c9c1]`} />
            <div className="grid min-w-0 flex-1 gap-1">
                <span className="text-xs text-slate-300">{title}</span>
                {children}
            </div>
        </div>
    )
}

export default function Reports() {
    const { user, company } = useIdentity()
    const services = company?.services ?? []
    const [draft, setFilters] = useState<Partial<ReportFilters>>({})
    const resource = draft.resource && services.includes(draft.resource) ? draft.resource : services[0]
    const defaults = useApi<Analysis>(resource ? analysisPath(resource, 30) : null)
    const filters: ReportFilters = { resource, start: draft.start ?? defaults.data?.start ?? '',
        end: draft.end ?? defaults.data?.end ?? '', zone: draft.zone ?? '', type: draft.type ?? 'summary' }
    const [status, setStatus] = useState('')
    const [scheduleError, setScheduleError] = useState('')
    const dialog = useRef<HTMLDialogElement>(null)
    const activityResult = useApi<ReportActivity[]>('/reports/activity', 30000)
    const meters = useApi<Meter[]>('/meters')
    const zones = [...new Set((meters.data ?? []).filter((meter) => meter.service === resource).map((meter) => meter.location))]
    const activity = activityResult.data ?? []
    const days = (Date.parse(filters.end) - Date.parse(filters.start)) / 86400000 + 1
    const valid = Boolean(resource && Number.isInteger(days) && days >= 1 && days <= 366)
    const result = useApi<Analysis>(valid ? analysisPath(resource, days, filters.end, filters.zone) : null)
    const report = result.data
    if (!resource) return <RequestStatus />
    const zoneColor = (name: string) => colors[Math.max(0, report?.zones.findIndex((zone) => zone.name === name) ?? 0) % colors.length]
    const { label, unit, icon } = resources[filters.resource]
    const hasReadings = Boolean(report?.readingCount)
    const canDownload = Boolean(report && hasReadings)
    const measure = (value: number) => `${numberFormat.format(value)} ${unit}`
    const comparison = report?.change == null
        ? 'Sin datos del período anterior'
        : `${report.change > 0 ? '+' : ''}${numberFormat.format(report.change)} % vs. período anterior`
    const empty = <p className="px-2 text-center text-sm text-slate-400">
        {report ? 'Sin lecturas para los filtros seleccionados.' : 'Selecciona un rango de hasta 366 días.'}
    </p>
    const metrics = [
        { title: 'Consumo total', icon, value: hasReadings && report ? measure(report.total) : '—', detail: comparison },
        { title: 'Costo total', icon: 'bx-dollar', value: '—', detail: 'Tarifa sin configurar' },
        { title: 'Ahorro potencial', icon: 'bx-leaf', value: '—', detail: 'Meta de consumo sin configurar' },
        { title: 'CO₂ evitado', icon: 'bx-cloud', value: '—', detail: 'Factor de emisión sin configurar' },
    ]

    function updateFilters(update: Partial<ReportFilters>) {
        setFilters((current) => ({ ...current, ...update }))
        setStatus('')
    }

    async function addActivity(action: ReportActivity['action'], entryFilters: ReportFilters, scheduledFor?: string) {
        await api('/reports/activity', 'POST', { action, filters: entryFilters, scheduledFor })
        activityResult.reload()
    }

    function exportCsv(entryFilters: ReportFilters, report: Analysis) {
        const csv = createReportCsv(entryFilters, report)
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = `netometers-${entryFilters.type}-${entryFilters.resource}-${entryFilters.start}-${entryFilters.end}.csv`
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    async function download(type: ReportType) {
        if (!report || !canDownload) return
        const entryFilters = { ...filters, type }
        try {
            await addActivity('download', entryFilters)
            exportCsv(entryFilters, report)
            setStatus('Reporte CSV preparado para descarga.')
        } catch (failure) {
            setStatus((failure as Error).message)
        }
    }

    async function downloadScheduled(entry: ReportActivity) {
        try {
            const report = await api<Analysis>(`/reports/activity/${entry.id}`)
            exportCsv(entry.filters, report)
        } catch (failure) {
            setStatus((failure as Error).message)
        }
    }

    async function schedule(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!canDownload) return
        const form = event.currentTarget
        const value = new FormData(event.currentTarget).get('scheduledFor')
        const timestamp = Date.parse(`${value}-04:00`)
        if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
            setScheduleError('Selecciona una fecha y hora futuras.')
            return
        }
        try {
            await addActivity('schedule', filters, new Date(timestamp).toISOString())
            form.reset()
            dialog.current?.close()
            setStatus('Reporte programado.')
        } catch (failure) {
            setScheduleError((failure as Error).message)
        }
    }

    return (
        <div className="min-w-0 overflow-auto bg-[#0b121d] p-4 text-gray-100 md:p-5">
            <div className="mx-auto grid max-w-[1600px] gap-3">
                <header className="flex flex-wrap items-center justify-between gap-3 pb-1">
                    <div className="flex items-center gap-3">
                        <div className="grid size-12 shrink-0 place-items-center rounded-lg bg-[#124b68] text-3xl text-[#00c9c1]">
                            <i aria-hidden="true" className="bx bx-file" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-semibold">Reportes</h1>
                            <p className="text-sm text-slate-300">Genera y descarga reportes de consumo.</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {user.role === 'admin' && <button type="button" disabled={!canDownload} onClick={() => { setStatus(''); setScheduleError(''); dialog.current?.showModal() }}
                            className={`${buttonClass} bg-[#07182e] hover:bg-[#0c213b]`}>
                            <i aria-hidden="true" className="bx bx-calendar text-lg text-[#00c9c1]" /> Programar reporte
                        </button>}
                        <button type="button" disabled={!canDownload} onClick={() => download(filters.type)}
                            className={`${buttonClass} bg-[#00c9c1] font-semibold text-[#07182e] hover:bg-[#66dcd6]`}>
                            <i aria-hidden="true" className="bx bx-download text-lg" /> Exportar CSV
                        </button>
                    </div>
                </header>

                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.45fr)_repeat(3,minmax(0,1fr))]">
                    <FilterCard title="Rango de fechas" icon="bx-calendar">
                        <div className="grid grid-cols-2 gap-1">
                            <input type="date" aria-label="Fecha de inicio" value={filters.start} max={filters.end || undefined}
                                onChange={(event) => updateFilters({ start: event.target.value })} className={inputClass} />
                            <input type="date" aria-label="Fecha de fin" value={filters.end} min={filters.start || undefined}
                                onChange={(event) => updateFilters({ end: event.target.value })} className={inputClass} />
                        </div>
                    </FilterCard>
                    <FilterCard title="Tipo de servicio" icon="bx-layer">
                        <select aria-label="Tipo de servicio" value={filters.resource} className={inputClass}
                            onChange={(event) => updateFilters({ resource: event.target.value as Resource, start: undefined, end: undefined, zone: '' })}>
                            {services.map((key) => <option key={key} value={key}>{resources[key].label}</option>)}
                        </select>
                    </FilterCard>
                    <FilterCard title="Zona" icon="bx-buildings">
                        <select aria-label="Zona" value={filters.zone} className={inputClass}
                            onChange={(event) => updateFilters({ zone: event.target.value as ReportFilters['zone'] })}>
                            <option value="">Todas las zonas</option>
                            {zones.map((zone) => <option key={zone}>{zone}</option>)}
                        </select>
                    </FilterCard>
                    <FilterCard title="Tipo de reporte" icon="bx-file">
                        <select aria-label="Tipo de reporte" value={filters.type} className={inputClass}
                            onChange={(event) => updateFilters({ type: event.target.value as ReportType })}>
                            {Object.entries(reportTypes).map(([key, option]) => <option key={key} value={key}>{option.label}</option>)}
                        </select>
                    </FilterCard>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-400">
                    <span>{label}</span>
                    {(result.loading || result.error || defaults.error || activityResult.error) && <RequestStatus loading={result.loading} error={result.error ?? defaults.error ?? activityResult.error} />}
                    {!report && <span className="text-amber-300">Ingresa un rango de fechas válido.</span>}
                    <span role="status">{status}</span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {metrics.map((metric) => (
                        <div key={metric.title} className="flex items-start gap-3 rounded-xl border border-[#15365b] bg-[#07182e] p-3.5">
                            <i aria-hidden="true" className={`bx ${metric.icon} grid size-10 shrink-0 place-items-center rounded-full bg-[#124b68] text-2xl text-[#00c9c1]`} />
                            <div>
                                <h2 className="text-xs text-slate-300">{metric.title}</h2>
                                <p className="my-0.5 text-xl font-semibold tabular-nums">{metric.value}</p>
                                <p className="text-xs text-slate-400">{metric.detail}</p>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                    <DashboardPanel title={`Consumo por zona (${unit})`} icon="bx-bar-chart">
                        <div className="h-48 min-w-0">
                            {hasReadings && report ? (
                                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                                    <BarChart data={report.zones} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                                        <CartesianGrid stroke="#183450" />
                                        <XAxis dataKey="name" interval={0} tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                                        <YAxis width={48} tick={{ fill: '#cbd5e1', fontSize: 11 }} tickFormatter={(value) => numberFormat.format(value)} />
                                        <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#cbd5e1' }} itemStyle={{ color: '#00c9c1' }}
                                            formatter={(value) => [measure(Number(value)), 'Consumo']} cursor={{ fill: '#0c213b' }} />
                                        <Bar dataKey="value" maxBarSize={64} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                                            {report.zones.map(({ name }) => <Cell key={name} fill={zoneColor(name)} />)}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            ) : <div className="grid h-full place-items-center">{empty}</div>}
                        </div>
                    </DashboardPanel>

                    <DashboardPanel title="Distribución de consumo" icon="bx-pie-chart-alt-2">
                        {report && report.total > 0 ? (
                            <div className="flex min-h-48 flex-wrap items-center justify-center gap-5">
                                <div className="relative size-36 shrink-0">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie data={report.zones} dataKey="value" nameKey="name" innerRadius="65%" outerRadius="97%"
                                                stroke="#07182e" isAnimationActive={false}>
                                                {report.zones.map(({ name }) => <Cell key={name} fill={zoneColor(name)} />)}
                                            </Pie>
                                        </PieChart>
                                    </ResponsiveContainer>
                                    <div className="pointer-events-none absolute inset-0 grid content-center text-center">
                                        <strong className="text-lg tabular-nums">{numberFormat.format(report.total)}</strong>
                                        <span className="text-xs text-slate-300">{unit}</span>
                                    </div>
                                </div>
                                <ul className="grid min-w-32 flex-1 gap-3 text-xs">
                                    {report.zones.map(({ name, value }) => (
                                        <li key={name} className="flex items-center gap-2">
                                            <span className="size-2.5 shrink-0 rounded-full" style={{ background: zoneColor(name) }} />
                                            <span className="flex-1">{name}</span>
                                            <span className="tabular-nums">{numberFormat.format(value / report.total * 100)} %</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : <div className="grid min-h-48 place-items-center">
                            {hasReadings ? <p className="text-sm text-slate-400">El consumo del período es cero.</p> : empty}
                        </div>}
                    </DashboardPanel>
                </div>

                <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <DashboardPanel title="Reportes disponibles" icon="bx-file">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="bg-[#0c213b] text-slate-300">
                                    <tr>
                                        <th scope="col" className="p-2 font-medium">Nombre del reporte</th>
                                        <th scope="col" className="p-2 font-medium">Descripción</th>
                                        <th scope="col" className="p-2 font-medium">Última descarga</th>
                                        <th scope="col" className="p-2 font-medium">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#15365b]">
                                    {(Object.entries(reportTypes) as [ReportType, typeof reportTypes[ReportType]][]).map(([type, item]) => {
                                        const last = activity.find((entry) => entry.action === 'download' && entry.filters.type === type)
                                        return (
                                            <tr key={type} className={type === filters.type ? 'bg-[#0c213b]/60' : undefined}>
                                                <th scope="row" className="p-2 font-medium">
                                                    <span className="flex items-center gap-2">
                                                        <i aria-hidden="true" className="bx bx-file text-[#00c9c1]" />{item.name}
                                                    </span>
                                                </th>
                                                <td className="p-2 text-slate-300">{item.description}</td>
                                                <td className="whitespace-nowrap p-2">{last ? dateFormat.format(new Date(last.createdAt)) : '—'}</td>
                                                <td className="p-2">
                                                    <button type="button" disabled={!canDownload} onClick={() => download(type)}
                                                        aria-label={`Descargar ${item.name.toLowerCase()}`}
                                                        className="inline-flex items-center gap-1 rounded-md border border-[#15365b] bg-[#0c213b] px-2 py-1 hover:bg-[#153d59] disabled:opacity-50">
                                                        <i aria-hidden="true" className="bx bx-download text-[#00c9c1]" /> Descargar
                                                    </button>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </DashboardPanel>

                    <DashboardPanel title="Actividad reciente" icon="bx-bell">
                        {activity.length ? (
                            <ol className="ml-1 grid gap-3 border-l border-[#078e96] pl-4 text-xs">
                                {activity.slice(0, 4).map((entry) => (
                                    <li key={entry.id} className="relative">
                                        <span className="absolute top-1 -left-[21px] size-2 rounded-full bg-[#00c9c1]" />
                                        <div className="flex flex-wrap justify-between gap-x-2">
                                            <strong className="font-medium">{entry.action === 'download' ? 'Reporte generado' : 'Programación guardada'}</strong>
                                            <span className="text-slate-400">{dateFormat.format(new Date(entry.createdAt))}</span>
                                        </div>
                                        <p className="text-slate-300">{reportTypes[entry.filters.type].name} · {resources[entry.filters.resource].label}</p>
                                        {entry.scheduledFor && <p className="text-slate-400">Fecha prevista {dateTimeFormat.format(new Date(entry.scheduledFor))}</p>}
                                        {entry.status === 'ready' && <button type="button" className={buttonClass} onClick={() => void downloadScheduled(entry)}>Descargar reporte</button>}
                                        {entry.status === 'unavailable' && <p>Servicio deshabilitado al momento de la generación.</p>}
                                    </li>
                                ))}
                            </ol>
                        ) : <p className="text-sm text-slate-400">Todavía no hay actividad en este navegador.</p>}
                    </DashboardPanel>
                </div>
            </div>

            <dialog ref={dialog} className="m-auto w-[min(92vw,420px)] rounded-xl border border-[#15365b] bg-[#07182e] p-5 text-gray-100 backdrop:bg-black/65"
                aria-labelledby="schedule-title">
                <form onSubmit={schedule} className="grid gap-4">
                    <h2 id="schedule-title" className="text-lg font-semibold">Programar reporte</h2>
                    <p className="text-sm text-slate-300">Guarda la fecha prevista y los filtros actuales en este navegador. La descarga se inicia manualmente.</p>
                    <label className="grid gap-1 text-sm">
                        Fecha y hora previstas (Santo Domingo)
                        <input name="scheduledFor" type="datetime-local" required className={inputClass} />
                    </label>
                    {scheduleError && <p role="alert" className="text-xs text-amber-300">{scheduleError}</p>}
                    <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => dialog.current?.close()} className={buttonClass}>Cancelar</button>
                        <button type="submit" className={`${buttonClass} bg-[#00c9c1] font-semibold text-[#07182e]`}>Guardar</button>
                    </div>
                </form>
            </dialog>
        </div>
    )
}
