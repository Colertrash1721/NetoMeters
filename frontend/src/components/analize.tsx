'use client'

import { useState } from 'react'
import {
    Area, AreaChart, CartesianGrid, Cell, Pie, PieChart,
    ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import Panel from '@/components/dashboardPanel'
import { analysisPath, resources, type Analysis, type Resource } from '@/services/analysis'
import { useApi } from '@/services/api'
import { RequestStatus, useIdentity } from './session'

const periods = [
    { days: 7, label: '7d' },
    { days: 30, label: '30d' },
    { days: 90, label: '90d' },
    { days: 365, label: '1 año' },
]

const chartColors = ['#00c9c1', '#168bd9', '#078e96', '#66dcd6']
const formatNumber = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 1 })
const shortDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'UTC' })
const formatDate = (date: string | null) => date ? fullDate.format(new Date(date.slice(0, 10))) : '—'
const tooltipStyle = { background: '#0c213b', border: '1px solid #15365b', borderRadius: 8 }

export default function Analize() {
    const services = useIdentity().company?.services ?? []
    const [selected, setResource] = useState<Resource>()
    const resource = selected && services.includes(selected) ? selected : services[0]
    const [days, setDays] = useState(30)
    const [endDate, setEndDate] = useState('')
    const result = useApi<Analysis>(resource ? analysisPath(resource, days, endDate) : null, 30000)
    const analysis = result.data
    if (!resource) return <RequestStatus />
    const { label, unit, icon } = resources[resource]
    const { history, ranking, peak, total, change, hourly, start, end, latest, daysWithReadings, readingCount } = analysis ?? { history: [], ranking: [], peak: null, total: 0, change: null, hourly: false, start: '', end: '', latest: null, daysWithReadings: 0, readingCount: 0 }
    const hasReadings = readingCount > 0
    const measure = (value: number) => `${formatNumber.format(value)} ${unit}`
    const timeLabel = (time: string) => hourly ? time.slice(11) : shortDate.format(new Date(time))
    const comparison = change === null
        ? 'Sin datos del período anterior'
        : `${change > 0 ? '+' : ''}${formatNumber.format(change)} % vs. período anterior`
    const metrics = [
        { title: 'Consumo total', icon, value: hasReadings ? measure(total) : '—', detail: comparison, detailColor: change === null ? undefined : change > 0 ? 'text-amber-300' : 'text-[#00c9c1]' },
        { title: 'Costo estimado', icon: 'bx-dollar', value: '—', detail: 'Tarifa sin configurar' },
        { title: 'Ahorro potencial', icon: 'bx-leaf', value: '—', detail: 'Meta de consumo sin configurar' },
        { title: 'CO₂ evitado', icon: 'bx-cloud', value: '—', detail: 'Factor de emisión sin configurar' },
    ]
    const empty = <p className="text-sm text-slate-400">Sin lecturas para el período seleccionado.</p>

    return (
        <div className="min-w-0 overflow-auto bg-[#0b121d] p-4 text-gray-100 outline-[#00c9c1] md:p-5">
            <div className="mx-auto grid max-w-[1600px] gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 rounded-lg border border-[#15365b] bg-[#07182e] px-3 py-1.5">
                        <i aria-hidden="true" className={`bx ${icon} text-xl text-[#00c9c1]`} />
                        <span className="sr-only">Tipo de servicio</span>
                        <select
                            className="cursor-pointer bg-[#07182e] text-sm text-white"
                            value={resource}
                            onChange={(event) => {
                                setResource(event.target.value as Resource)
                                setEndDate('')
                            }}
                        >
                            {services.map((key) => (
                                <option key={key} value={key}>{resources[key].label}</option>
                            ))}
                        </select>
                    </label>
                    {(result.loading || result.error) && <RequestStatus {...result} />}
                </div>

                <header className="flex flex-wrap items-center justify-between gap-3 py-1">
                    <div className="flex items-center gap-3">
                        <div className="grid size-12 shrink-0 place-items-center rounded-lg bg-[#124b68] text-3xl text-[#00c9c1]">
                            <i aria-hidden="true" className="bx bx-bar-chart-alt-2" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-semibold">Análisis</h1>
                            <p className="text-sm text-slate-300">Explora el consumo de {label.toLowerCase()} por período.</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div role="group" aria-label="Duración del período" className="flex rounded-lg border border-[#15365b] bg-[#07182e] p-0.5">
                            {periods.map((period) => (
                                <button
                                    key={period.days}
                                    type="button"
                                    aria-pressed={days === period.days}
                                    onClick={() => setDays(period.days)}
                                    className={`rounded-md px-3 py-1.5 text-xs ${days === period.days ? 'bg-[#078e96] text-white' : 'hover:bg-[#153d59]'}`}
                                >
                                    {period.label}
                                </button>
                            ))}
                        </div>
                        <input
                            type="date"
                            aria-label="Fecha de fin del período"
                            value={end}
                            min="1900-01-01"
                            max={latest ?? undefined}
                            onChange={(event) => {
                                if (event.currentTarget.validity.valid) setEndDate(event.currentTarget.value)
                            }}
                            className="rounded-lg border border-[#15365b] bg-[#07182e] px-2 py-1.5 text-xs [color-scheme:dark]"
                        />
                    </div>
                </header>

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {metrics.map((metric) => (
                        <div key={metric.title} className="flex items-start gap-3 rounded-xl border border-[#15365b] bg-[#07182e] p-3.5">
                            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#124b68] text-2xl text-[#00c9c1]">
                                <i aria-hidden="true" className={`bx ${metric.icon}`} />
                            </span>
                            <div>
                                <h2 className="text-xs text-slate-300">{metric.title}</h2>
                                <p className="my-0.5 text-xl font-semibold tabular-nums">{metric.value}</p>
                                <p className={`text-xs ${metric.detailColor ?? 'text-slate-400'}`}>{metric.detail}</p>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="grid gap-3 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
                    <Panel title="Consumo histórico" icon="bx-bar-chart">
                        <div className="h-56 min-w-0">
                            {hasReadings ? (
                                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                                    <AreaChart data={history} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                                        <defs>
                                            <linearGradient id="analysis-consumption" x1="0" x2="0" y1="0" y2="1">
                                                <stop offset="0%" stopColor="#00c9c1" stopOpacity={0.38} />
                                                <stop offset="100%" stopColor="#00c9c1" stopOpacity={0.04} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid stroke="#183450" />
                                        <XAxis dataKey="time" tickFormatter={timeLabel} tick={{ fill: '#cbd5e1', fontSize: 11 }} minTickGap={24} />
                                        <YAxis width={48} tick={{ fill: '#cbd5e1', fontSize: 11 }} tickFormatter={(value) => formatNumber.format(value)} />
                                        <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: '#cbd5e1' }} itemStyle={{ color: '#00c9c1' }}
                                            labelFormatter={(value) => timeLabel(String(value))}
                                            formatter={(value) => [measure(Number(value)), 'Consumo']} />
                                        <ReferenceLine y={total / history.length} stroke="#078e96" strokeDasharray="5 4" />
                                        <Area type="monotone" dataKey="value" stroke="#00c9c1" strokeWidth={2.5}
                                            fill="url(#analysis-consumption)" dot={history.length < 15} isAnimationActive={false} />
                                    </AreaChart>
                                </ResponsiveContainer>
                            ) : <div className="grid h-full place-items-center">{empty}</div>}
                        </div>
                    </Panel>

                    <Panel title="Distribución de consumo" icon="bx-pie-chart-alt-2">
                        {total > 0 ? (
                            <div className="flex min-h-56 flex-wrap items-center justify-center gap-4">
                                <div className="relative size-36 shrink-0">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie data={ranking} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="97%"
                                                stroke="#07182e" isAnimationActive={false}>
                                                {ranking.map(({ name }, index) => <Cell key={name} fill={chartColors[index % chartColors.length]} />)}
                                            </Pie>
                                        </PieChart>
                                    </ResponsiveContainer>
                                    <div className="pointer-events-none absolute inset-0 grid content-center text-center">
                                        <strong className="text-lg tabular-nums">{formatNumber.format(total)}</strong>
                                        <span className="text-xs text-slate-300">{unit}</span>
                                    </div>
                                </div>
                                <ul className="grid min-w-28 flex-1 gap-3 text-xs">
                                    {ranking.map(({ name, value }, index) => (
                                        <li key={name} className="flex items-center gap-2">
                                            <span className="size-2.5 shrink-0 rounded-full" style={{ background: chartColors[index % chartColors.length] }} />
                                            <span className="flex-1">{name}</span>
                                            <span className="tabular-nums">{formatNumber.format(value / total * 100)} %</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : hasReadings ? <p className="text-sm text-slate-400">El consumo del período es cero.</p> : empty}
                    </Panel>
                </div>

                <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
                    <Panel title="Patrones y tendencias" icon="bx-trending-up">
                        {hasReadings ? (
                            <ul className="grid gap-1.5 text-xs">
                                <li className="flex items-center gap-2 rounded-lg bg-[#0c213b] p-2">
                                    <i aria-hidden="true" className="bx bx-line-chart text-xl text-[#00c9c1]" />
                                    <div><p>Variación del consumo</p><p className="text-slate-300">{comparison}</p></div>
                                </li>
                                {peak && (
                                    <li className="flex items-center gap-2 rounded-lg bg-[#0c213b] p-2">
                                        <i aria-hidden="true" className="bx bx-time-five text-xl text-[#00c9c1]" />
                                        <div>
                                            <p>Pico de consumo</p>
                                            <p className="text-slate-300">
                                                {measure(peak.value)} · {formatDate(peak.time)}{hourly && ` · ${timeLabel(peak.time)}`}
                                            </p>
                                        </div>
                                    </li>
                                )}
                                <li className="flex items-center gap-2 rounded-lg bg-[#0c213b] p-2">
                                    <i aria-hidden="true" className="bx bx-calendar-check text-xl text-[#00c9c1]" />
                                    <div>
                                        <p>Cobertura de lecturas</p>
                                        <p className="text-slate-300">{daysWithReadings} de {days} días con datos.</p>
                                    </div>
                                </li>
                            </ul>
                        ) : empty}
                    </Panel>

                    <Panel title="Ranking de medidores" icon="bx-trophy">
                        {hasReadings ? (
                            <ol className="grid gap-3 py-1 text-xs">
                                {ranking.map(({ name, value }) => (
                                    <li key={name} className="grid grid-cols-[minmax(4rem,auto)_1fr_minmax(4rem,auto)] items-center gap-2">
                                        <span>{name}</span>
                                        <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-[#0c213b]">
                                            <div className="h-full rounded-full bg-linear-to-r from-[#078e96] to-[#00c9c1]"
                                                style={{ width: `${ranking[0].value > 0 ? value / ranking[0].value * 100 : 0}%` }} />
                                        </div>
                                        <span className="text-right tabular-nums">{measure(value)}</span>
                                    </li>
                                ))}
                            </ol>
                        ) : empty}
                    </Panel>

                    <Panel title="Resumen del período" icon="bx-calendar">
                        <dl className="divide-y divide-[#15365b] text-xs">
                            {[
                                ['Fecha de inicio', formatDate(start)],
                                ['Fecha de fin', formatDate(end)],
                                ['Días del período', days],
                                ['Medidores con lecturas', ranking.length],
                                ['Promedio por día con lecturas', hasReadings ? measure(total / daysWithReadings) : '—'],
                            ].map(([name, value]) => (
                                <div key={name} className="flex justify-between gap-2 py-1.5">
                                    <dt className="text-slate-300">{name}</dt>
                                    <dd className="text-right tabular-nums">{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </Panel>
                </div>
            </div>
        </div>
    )
}
