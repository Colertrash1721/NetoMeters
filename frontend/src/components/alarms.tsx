'use client'

import { useMemo, useRef, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import DashboardPanel from '@/components/dashboardPanel'
import { resources, type Resource } from '@/services/analysis'
import { api, useApi } from '@/services/api'
import { RequestStatus, useIdentity } from './session'
import {
    activityPeriods, getAlarmActivity, getAlarmOverview, type Alarm, type AlarmPeriod,
} from '@/services/alarms'

const dateOptions = { timeZone: 'America/Santo_Domingo' }
const dateTime = new Intl.DateTimeFormat('es-DO', { ...dateOptions, dateStyle: 'medium', timeStyle: 'short' })
const shortDate = new Intl.DateTimeFormat('es-DO', { ...dateOptions, day: 'numeric', month: 'short' })
const hourTime = new Intl.DateTimeFormat('es-DO', { ...dateOptions, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const actionClass = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-[#15365b] bg-[#0c213b] px-2.5 py-1.5 text-xs text-slate-100 hover:bg-[#153d59] focus-visible:outline-[#00c9c1]'

const severities = {
    critical: { label: 'Crítica', status: 'Activa', icon: 'bx-error', badge: 'bg-rose-500/15 text-rose-300', accent: 'border-l-rose-500' },
    warning: { label: 'Advertencia', status: 'Activa', icon: 'bx-error', badge: 'bg-amber-400/15 text-amber-300', accent: 'border-l-amber-400' },
    info: { label: 'Informativa', status: 'Alerta', icon: 'bx-info-circle', badge: 'bg-sky-500/15 text-sky-300', accent: 'border-l-sky-400' },
}
const resourceColors: Record<Resource, string> = {
    electricity: 'bg-rose-500/15 text-rose-300',
    gas: 'bg-amber-400/15 text-amber-300',
    water: 'bg-cyan-500/15 text-cyan-200',
}

function AlarmTable({ rows, selected, onSelect, empty }: {
    rows: Alarm[]
    selected?: string
    onSelect: (alarm: Alarm) => void
    empty: string
}) {
    if (!rows.length) return <p className="rounded-lg bg-[#0c213b] p-4 text-sm text-slate-300">{empty}</p>

    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
                <thead className="bg-[#0c213b] text-slate-300">
                    <tr>
                        {['ID', 'Medidor', 'Tipo', 'Descripción', 'Fecha y hora', 'Estado', 'Acciones'].map((title) => (
                            <th key={title} scope="col" className="px-2 py-2 font-medium">{title}</th>
                        ))}
                    </tr>
                </thead>
                <tbody className="divide-y divide-[#15365b]">
                    {rows.map((alarm) => {
                        const severity = severities[alarm.severity]
                        const resource = resources[alarm.resource]
                        const isResolved = alarm.resolvedAt !== undefined
                        return (
                            <tr key={alarm.id} className={alarm.id === selected ? 'bg-[#0c213b]' : 'hover:bg-[#0c213b]/60'}>
                                <th scope="row" className={`whitespace-nowrap border-l-2 px-2 py-2.5 font-medium ${isResolved ? 'border-l-transparent' : severity.accent}`}>
                                    #{alarm.id}
                                </th>
                                <td className="whitespace-nowrap px-2 py-2.5">{alarm.meter}</td>
                                <td className="px-2 py-2.5">
                                    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 ${resourceColors[alarm.resource]}`}>
                                        <i aria-hidden="true" className={`bx ${resource.icon} text-sm`} />{resource.label}
                                    </span>
                                </td>
                                <td className="px-2 py-2.5">{alarm.title}</td>
                                <td className="px-2 py-2.5 text-slate-300">
                                    <time dateTime={new Date(alarm.occurredAt).toISOString()}>{dateTime.format(alarm.occurredAt)}</time>
                                </td>
                                <td className="px-2 py-2.5">
                                    <span className={`whitespace-nowrap rounded-full px-2 py-1 ${isResolved ? 'bg-emerald-500/15 text-emerald-300' : severity.badge}`}>
                                        {isResolved ? 'Resuelta' : severity.status}
                                    </span>
                                </td>
                                <td className="px-2 py-2.5">
                                    <button type="button" className={actionClass} onClick={() => onSelect(alarm)}
                                        aria-label={`Ver alarma ${alarm.id}`} aria-pressed={alarm.id === selected}>
                                        <i aria-hidden="true" className="bx bx-show text-[#00c9c1]" /> Ver
                                    </button>
                                </td>
                            </tr>
                        )
                    })}
                </tbody>
            </table>
        </div>
    )
}

export default function Alarms() {
    const [zone, setZone] = useState('')
    const [period, setPeriod] = useState<AlarmPeriod>('24h')
    const [selectedId, setSelectedId] = useState('')
    const [showAll, setShowAll] = useState(false)
    const detailPanel = useRef<HTMLDivElement>(null)
    const detailDialog = useRef<HTMLDialogElement>(null)
    const { user } = useIdentity()
    const result = useApi<Alarm[]>('/alerts', 30000)
    const [resolveError, setResolveError] = useState('')
    const alarmReference = useMemo(() => Math.max(new Date().getTime(), result.data?.[0]?.occurredAt ?? 0), [result.data])
    const overview = useMemo(() => getAlarmOverview(result.data ?? [], zone, alarmReference), [result.data, zone, alarmReference])
    const zones = [...new Set((result.data ?? []).map((alarm) => alarm.zone))]
    const { selected, open, resolved, activeCount, informationalCount, recentlyResolvedCount, recentCount, recentChange } = overview
    const activity = useMemo(() => getAlarmActivity(selected, period, alarmReference), [selected, period, alarmReference])
    const alarm = selected.find(({ id }) => id === selectedId) ?? open[0] ?? resolved[0]
    const severity = alarm && severities[alarm.severity]
    const formatTick = period === '24h' ? hourTime : shortDate
    async function resolve() {
        if (!alarm) return
        setResolveError('')
        try {
            await api(`/alerts/${alarm.id}/resolve`, 'POST')
            detailDialog.current?.close()
            result.reload()
        } catch (failure) {
            setResolveError((failure as Error).message)
        }
    }
    if (!result.data) return <RequestStatus {...result} />
    const metrics = [
        { title: 'Alarmas activas', value: activeCount, detail: 'Críticas y advertencias abiertas', icon: 'bx-error', style: severities.critical.badge },
        { title: 'Alertas', value: informationalCount, detail: 'Eventos informativos abiertos', icon: 'bx-info-circle', style: severities.info.badge },
        { title: 'Resueltas', value: recentlyResolvedCount, detail: 'Cerradas en las últimas 24 h', icon: 'bx-check-circle', style: 'bg-emerald-500/15 text-emerald-300' },
        { title: 'Últimas 24h', value: recentCount, detail: `${recentChange > 0 ? '+' : ''}${recentChange} vs. las 24 h anteriores`, icon: 'bx-time-five', style: 'bg-violet-500/15 text-violet-300' },
    ]

    function selectAlarm(item: Alarm) {
        setSelectedId(item.id)
        detailPanel.current?.focus()
    }

    return (
        <div className="min-w-0 overflow-auto bg-[#0b121d] p-4 text-gray-100 md:p-5">
            <div className="mx-auto grid max-w-[1600px] gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-[#15365b] bg-[#07182e] px-3 py-1.5">
                        <i aria-hidden="true" className="bx bx-buildings text-lg text-[#00c9c1]" />
                        <span className="sr-only">Zona</span>
                        <select value={zone} className="cursor-pointer bg-[#07182e] text-sm text-white focus-visible:outline-[#00c9c1]"
                            onChange={(event) => {
                                setZone(event.target.value)
                                setSelectedId('')
                                setShowAll(false)
                            }}>
                            <option value="">Todas las zonas</option>
                            {zones.map((item) => <option key={item}>{item}</option>)}
                        </select>
                    </label>
                    <span className="text-xs text-slate-400">{result.loading ? 'Cargando…' : `Actualizado ${dateTime.format(alarmReference)}`}</span>
                </div>

                <header className="flex items-center gap-3 pb-1">
                    <div className="grid size-12 shrink-0 place-items-center rounded-lg bg-[#124b68] text-3xl text-[#00c9c1]">
                        <i aria-hidden="true" className="bx bx-bell" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-semibold">Alarmas</h1>
                        <p className="text-sm text-slate-300">Consulta las alertas de tus medidores y revisa su actividad.</p>
                    </div>
                </header>

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {metrics.map((metric) => (
                        <div key={metric.title} className="flex items-start gap-3 rounded-xl border border-[#15365b] bg-[#07182e] p-3.5">
                            <span className={`grid size-10 shrink-0 place-items-center rounded-full text-2xl ${metric.style}`}>
                                <i aria-hidden="true" className={`bx ${metric.icon}`} />
                            </span>
                            <div>
                                <h2 className="text-xs text-slate-300">{metric.title}</h2>
                                <p className="my-0.5 text-2xl font-semibold tabular-nums">{metric.value}</p>
                                <p className="text-xs text-slate-400">{metric.detail}</p>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
                    <div className="grid min-w-0 gap-3">
                        <DashboardPanel title="Alarmas activas" icon="bx-error">
                            <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                                <span>{activeCount} activas · {informationalCount} informativas</span>
                                {open.length > 2 && (
                                    <button type="button" className={actionClass} aria-expanded={showAll}
                                        onClick={() => setShowAll((current) => !current)}>
                                        {showAll ? 'Ver menos' : 'Ver todas'}
                                        <i aria-hidden="true" className={`bx ${showAll ? 'bx-chevron-up' : 'bx-right-arrow-alt'}`} />
                                    </button>
                                )}
                            </div>
                            <AlarmTable rows={showAll ? open : open.slice(0, 2)} selected={alarm?.id}
                                onSelect={selectAlarm} empty="No hay eventos abiertos en esta zona." />
                        </DashboardPanel>
                        <DashboardPanel title="Alertas recientes" icon="bx-time-five">
                            <AlarmTable rows={resolved.slice(0, 4)} selected={alarm?.id}
                                onSelect={selectAlarm} empty="No hay alertas resueltas en esta zona." />
                        </DashboardPanel>
                    </div>

                    <div className="grid min-w-0 gap-3">
                        <DashboardPanel title="Actividad de alarmas" icon="bx-bar-chart">
                            <div role="group" aria-label="Período de actividad" className="mb-3 flex w-fit rounded-lg border border-[#15365b] p-0.5">
                                {Object.entries(activityPeriods).map(([key, item]) => (
                                    <button key={key} type="button" aria-pressed={key === period}
                                        onClick={() => setPeriod(key as AlarmPeriod)}
                                        className={`rounded-md px-2.5 py-1 text-xs focus-visible:outline-[#00c9c1] ${key === period ? 'bg-[#078e96] text-white' : 'hover:bg-[#153d59]'}`}>
                                        {item.label}
                                    </button>
                                ))}
                            </div>
                            <div className="h-44 min-w-0">
                                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                                    <AreaChart data={activity} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                                        <defs>
                                            <linearGradient id="alarm-activity-fill" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor="#00c9c1" stopOpacity={0.38} />
                                                <stop offset="100%" stopColor="#00c9c1" stopOpacity={0.04} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid stroke="#183450" />
                                        <XAxis dataKey="from" tickFormatter={(value) => formatTick.format(value)}
                                            minTickGap={22} tick={{ fill: '#cbd5e1', fontSize: 10 }} />
                                        <YAxis width={31} allowDecimals={false} tick={{ fill: '#cbd5e1', fontSize: 10 }} />
                                        <Tooltip contentStyle={{ background: '#0c213b', border: '1px solid #15365b', borderRadius: 8 }}
                                            labelStyle={{ color: '#cbd5e1' }} itemStyle={{ color: '#00c9c1' }}
                                            labelFormatter={(value, payload) => {
                                                const to = payload[0]?.payload.to
                                                if (typeof to !== 'number') return formatTick.format(Number(value))
                                                return `${formatTick.format(Number(value))} – ${formatTick.format(to)}`
                                            }} />
                                        <Area type="monotone" dataKey="total" name="Eventos" stroke="#00c9c1" strokeWidth={2}
                                            fill="url(#alarm-activity-fill)" dot={{ r: 2 }} isAnimationActive={false} />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </DashboardPanel>

                        <div ref={detailPanel} tabIndex={-1} className="rounded-xl focus:outline-2 focus:outline-[#00c9c1]" aria-label="Detalles de alarma">
                            <DashboardPanel title="Detalles de alarma" icon="bx-info-circle">
                                {alarm && severity ? (
                                    <>
                                        <div className="flex items-center gap-3">
                                            <span className={`grid size-12 shrink-0 place-items-center rounded-full text-2xl ${severity.badge}`}>
                                                <i aria-hidden="true" className={`bx ${severity.icon}`} />
                                            </span>
                                            <div>
                                                <h3 className="text-sm font-semibold">{alarm.title}</h3>
                                                <p className="text-xs text-slate-300">{alarm.detail}</p>
                                            </div>
                                        </div>
                                        <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-[#15365b] pt-3">
                                            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                                                <dt className="text-slate-400">Medidor</dt><dd>{alarm.meter}</dd>
                                                <dt className="text-slate-400">Servicio</dt><dd>{resources[alarm.resource].label}</dd>
                                                <dt className="text-slate-400">Fecha</dt><dd>{dateTime.format(alarm.occurredAt)}</dd>
                                            </dl>
                                            <button type="button" onClick={() => detailDialog.current?.showModal()} className={actionClass}>
                                                Ver detalles <i aria-hidden="true" className="bx bx-right-arrow-alt text-[#00c9c1]" />
                                            </button>
                                        </div>
                                    </>
                                ) : <p className="text-sm text-slate-400">No hay alarmas para mostrar en esta zona.</p>}
                            </DashboardPanel>
                        </div>
                    </div>
                </div>
            </div>

            <dialog ref={detailDialog} aria-labelledby="alarm-dialog-title"
                className="m-auto w-[min(92vw,440px)] rounded-xl border border-[#15365b] bg-[#07182e] p-5 text-gray-100 backdrop:bg-black/65">
                {alarm && severity && (
                    <>
                        <h2 id="alarm-dialog-title" className="text-lg font-semibold">{alarm.title}</h2>
                        <p className="mt-2 text-sm text-slate-300">{alarm.detail}</p>
                        <dl className="my-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                            <dt className="text-slate-400">ID</dt><dd>#{alarm.id}</dd>
                            <dt className="text-slate-400">Medidor</dt><dd>{alarm.meter}</dd>
                            <dt className="text-slate-400">Zona</dt><dd>{alarm.zone}</dd>
                            <dt className="text-slate-400">Servicio</dt><dd>{resources[alarm.resource].label}</dd>
                            <dt className="text-slate-400">Severidad</dt><dd>{severity.label}</dd>
                            <dt className="text-slate-400">Registrada</dt><dd>{dateTime.format(alarm.occurredAt)}</dd>
                            <dt className="text-slate-400">Estado</dt><dd>{alarm.resolvedAt ? `Resuelta · ${dateTime.format(alarm.resolvedAt)}` : severity.status}</dd>
                        </dl>
                        {user.role === 'admin' && alarm.resolvedAt === undefined && <button type="button" className={actionClass} onClick={resolve}>Resolver alarma</button>}
                        {resolveError && <p role="alert">{resolveError}</p>}
                        <form method="dialog" className="flex justify-end">
                            <button className={actionClass}>Cerrar</button>
                        </form>
                    </>
                )}
            </dialog>
        </div>
    )
}
