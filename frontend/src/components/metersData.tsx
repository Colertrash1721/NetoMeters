'use client'
import { dominicanTime, dominicanClock } from '@/services/dominicanTime'

import { useMemo, useState } from 'react'
import { useApi, type Meter, type Reading } from '@/services/api'
import GasPanel from './gasPanel'
import { RequestStatus } from './session'

import {
    AreaChart,
    Area,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer
} from 'recharts'

interface MetersDataProps {
    meter: Meter
}

type Period = '1h' | '24h' | '7d' | '30d'

export default function MetersData({ meter }: MetersDataProps) {

    const [period, setPeriod] = useState<Period>('24h')

    const result = useApi<Reading[]>(`/readings?meter_id=${meter.id}&limit=2500`, 30000)
    const entries = result.data
    const datas = useMemo(() => (entries ?? []).filter(({ measurement_type }) => measurement_type === 'consumption')
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)), [entries])
    const limit = { '1h': 3600000, '24h': 86400000, '7d': 604800000, '30d': 2592000000 }[period]
    const latestReading = datas.at(-1)
    const end = latestReading ? Date.parse(latestReading.timestamp) : 0
    const readings = datas.filter(({ timestamp }) => Date.parse(timestamp) > end - limit)
    function metric(type: string) {
        const reading = entries?.filter(({ measurement_type }) => measurement_type === type)
            .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]
        return reading ? `${reading.value} ${reading.unit}` : '—'
    }
    const metricLabels = meter.service === 'electricity'
        ? [['Voltaje', 'voltage'], ['Corriente', 'current'], ['Potencia', 'power'], ['Factor de potencia', 'power_factor']]
        : [['Caudal', 'flow'], ['Presión', 'pressure']]

    // ESTADO DEL MEDIDOR

    const statusConfig = {
        Activo: {
            label: 'Online',
            color: 'bg-[#05574d] text-emerald-300'
        },
        Alerta: {
            label: 'Alerta',
            color: 'bg-[#8e6721] text-yellow-300'
        }
    }

    const status = statusConfig[
        meter.status as keyof typeof statusConfig
    ] ?? {
        label: meter.status,
        color: 'bg-gray-700 text-gray-300'
    }

    const report = entries?.find(row => row.metadata?.protocol === 'ZYMSG')?.metadata
    const gas = report ? {...report, status: meter.gas_status ?? report.status, alarm: meter.gas_alarm ?? report.alarm} : undefined
    const metrics = [
        { title: 'Consumo', value: metric('consumption'), description: 'Último consumo registrado', icon: 'bx-gauge' },
        ...(meter.service === 'gas' && gas && typeof gas.total_l === 'number' && typeof gas.status === 'number' ? [
            { title: 'Acumulado', value: (gas.total_l / 1000).toFixed(3) + ' m³', description: 'Contador del equipo', icon: 'bx-gauge' },
            { title: 'Batería', value: gas.battery_v + ' V', description: 'Señal ' + gas.rssi + ' dBm', icon: 'bx-battery' },
            { title: 'Válvula', value: ['Abierta', 'Cerrada', 'Sin definir', 'Anómala'][gas.status & 3], description: gas.alarm ? 'Código de alarma ' + gas.alarm : 'Sin alarmas del equipo', icon: 'bx-info-circle' }
        ] : metricLabels.map(([title, type]) => ({ title, value: metric(type), description: 'Última medición registrada', icon: 'bx-pulse' }))),
    ]
    if (result.error || !result.data) return <RequestStatus {...result} />

    return (

        <section className="w-full flex flex-col gap-3 text-gray-200">

            {/* HEADER */}

            <div className="bg-[#07182e] border border-[#15365b] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">

                <div className="flex items-center gap-4">

                    <div className="w-16 h-16 rounded-full bg-[#124b68] flex items-center justify-center shrink-0">

                        <i className="bx bx-devices text-3xl text-white" />

                    </div>

                    <div>

                        <span className="text-xs text-gray-400">
                            Medidor
                        </span>

                        <div className="flex items-center gap-3">

                            <h2 className="text-2xl font-medium">
                                {meter.name}
                            </h2>

                            <span className={`text-xs px-3 py-1 rounded-full ${status.color}`}>
                                {status.label}
                            </span>

                        </div>

                        <div className="flex flex-wrap gap-2 text-xs text-gray-400 mt-1">

                            <span>Código: {meter.code}</span>

                            <span>·</span>

                            <span>{meter.location}</span>

                        </div>

                    </div>

                </div>

                <div className="flex items-center gap-3 text-gray-400">

                    <i className="bx bx-time-five text-xl" />

                    <div>

                        <p className="text-xs">
                            Último reporte recibido
                        </p>

                        <p className="text-sm text-gray-200">
                            {meter.last_report_at ? dominicanTime(meter.last_report_at) : '—'}
                        </p>
                        <p className="mt-2 text-xs">Última actividad</p>
                        <p className="text-sm text-gray-200">
                            {meter.last_seen ? dominicanTime(meter.last_seen) : '—'}
                        </p>

                    </div>

                </div>

            </div>


            {meter.service === 'gas' && <GasPanel meter={meter} data={gas} />}
            {/* MÉTRICAS */}

            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">

                {metrics.map((metric) => (

                    <div
                        key={metric.title}
                        className="bg-[#07182e] border border-[#15365b] rounded-lg p-3 flex items-center gap-3"
                    >

                        <div className="w-11 h-11 rounded-full bg-[#153d59] flex items-center justify-center shrink-0">

                            <i className={`bx ${metric.icon} text-2xl text-[#d4f7f5]`} />

                        </div>

                        <div className="min-w-0">

                            <p className="text-xs text-gray-400">
                                {metric.title}
                            </p>

                            <p className="text-xl font-medium text-white truncate">
                                {metric.value}
                            </p>

                            <p className="text-[10px] text-gray-400">
                                {metric.description}
                            </p>

                        </div>

                    </div>

                ))}

            </div>


            {/* GRÁFICA DE CONSUMO */}

            <div className="bg-[#07182e] border border-[#15365b] rounded-lg p-4">

                <div className="flex flex-wrap justify-between items-center gap-3 mb-5">

                    <h3 className="font-semibold text-sm">
                        Histórico de consumo
                    </h3>

                    <div className="flex gap-1">

                        {(['1h', '24h', '7d', '30d'] as Period[]).map((item) => (

                            <button
                                key={item}
                                onClick={() => setPeriod(item)}
                                className={`px-3 py-1 rounded-md text-xs transition ${
                                    period === item
                                        ? 'bg-[#078e96] text-white'
                                        : 'bg-[#0c213b] text-gray-400 hover:bg-[#153d59]'
                                }`}
                            >
                                {item}
                            </button>

                        ))}

                    </div>

                </div>

                <div className="w-full h-[250px]">

                    {readings.length > 0 ? (

                        <ResponsiveContainer width="100%" height="100%">

                            <AreaChart data={readings}>

                                <defs>

                                    <linearGradient
                                        id="consumptionGradient"
                                        x1="0"
                                        y1="0"
                                        x2="0"
                                        y2="1"
                                    >

                                        <stop
                                            offset="0%"
                                            stopColor="#00c9c1"
                                            stopOpacity={0.35}
                                        />

                                        <stop
                                            offset="95%"
                                            stopColor="#00c9c1"
                                            stopOpacity={0}
                                        />

                                    </linearGradient>

                                </defs>

                                <CartesianGrid
                                    stroke="#183450"
                                    strokeDasharray="3 3"
                                />

                                <XAxis
                                    dataKey="timestamp"
                                    stroke="#8295ad"
                                    tick={{ fontSize: 10 }}
                                    tickLine={false}
                                    axisLine={false}
                                    tickFormatter={(value: string) =>
                                        dominicanClock(value)
                                    }
                                />

                                <YAxis
                                    stroke="#8295ad"
                                    tick={{ fontSize: 10 }}
                                    tickLine={false}
                                    axisLine={false}
                                />

                                <Tooltip labelFormatter={value => dominicanTime(String(value))}
                                    contentStyle={{
                                        backgroundColor: '#0c213b',
                                        border: '1px solid #17466b',
                                        borderRadius: '8px',
                                        color: '#fff'
                                    }}
                                    labelStyle={{
                                        color: '#9caec3'
                                    }}
                                    formatter={(value) => [
                                        `${value} ${meter.unit}`,
                                        'Consumo'
                                    ]}
                                />

                                <Area
                                    type="monotone"
                                    dataKey="value"
                                    stroke="#00c9c1"
                                    strokeWidth={2}
                                    fill="url(#consumptionGradient)"
                                    activeDot={{
                                        r: 5,
                                        fill: '#00c9c1'
                                    }}
                                />

                            </AreaChart>

                        </ResponsiveContainer>

                    ) : (

                        <div className="h-full flex flex-col items-center justify-center text-gray-500">

                            <i className="bx bx-line-chart text-4xl mb-2" />

                            <p className="text-sm">
                                No hay lecturas disponibles para este período.
                            </p>

                        </div>

                    )}

                </div>

            </div>


            {/* TABLA E INFORMACIÓN */}

            <div className="grid grid-cols-1 lg:grid-cols-[1.8fr_1fr] gap-3">

                {/* DATOS ENVIADOS */}

                <div className="bg-[#07182e] border border-[#15365b] rounded-lg overflow-hidden">

                    <div className="p-3 border-b border-[#15365b] flex items-center gap-2">

                        <i className="bx bx-data text-xl text-gray-400" />

                        <h3 className="text-sm font-medium">
                            Datos enviados
                        </h3>

                    </div>

                    <div className="overflow-x-auto">

                        <table className="w-full text-xs whitespace-nowrap">

                            <thead className="bg-[#0c213b] text-gray-400">

                                <tr>

                                    <th className="p-3 text-left font-normal">
                                        Fecha/Hora
                                    </th>

                                    <th className="p-3 text-left font-normal">
                                        Consumo ({meter.unit})
                                    </th>

                                </tr>

                            </thead>

                            <tbody>

                                {[...datas].reverse().map((reading, index) => (

                                    <tr
                                        key={`${reading.timestamp}-${index}`}
                                        className="border-t border-[#15365b] text-gray-300 hover:bg-[#0c213b]"
                                    >

                                        <td className="p-3">
                                            {dominicanTime(reading.timestamp)}
                                        </td>

                                        <td className="p-3">
                                            {reading.value} {reading.unit}
                                        </td>

                                    </tr>

                                ))}

                                {datas.length === 0 && (

                                    <tr>

                                        <td
                                            colSpan={2}
                                            className="p-6 text-center text-gray-500"
                                        >
                                            No hay datos registrados.
                                        </td>

                                    </tr>

                                )}

                            </tbody>

                        </table>

                    </div>

                </div>


                {/* INFORMACIÓN DEL MEDIDOR */}

                <div className="bg-[#07182e] border border-[#15365b] rounded-lg overflow-hidden">

                    <div className="p-3 border-b border-[#15365b] flex items-center gap-2">

                        <i className="bx bx-info-circle text-xl text-gray-400" />

                        <h3 className="text-sm font-medium">
                            Información del medidor
                        </h3>

                    </div>

                    <div className="p-3 flex flex-col gap-3 text-xs">

                        {[
                            ['Código', meter.code],
                            ['Nombre', meter.name],
                            ['Ubicación', meter.location],
                            ...metrics.slice(1).map(item => [item.title, item.value]),
                            ['Instalación', meter.installed_on]
                        ].map(([label, value]) => (

                            <div
                                key={label}
                                className="flex justify-between items-start gap-2"
                            >

                                <span className="text-gray-400">
                                    {label}
                                </span>

                                <span className="text-gray-200 text-right">
                                    {value}
                                </span>

                            </div>

                        ))}

                        <div className="flex justify-between items-center">

                            <span className="text-gray-400">
                                Estado
                            </span>

                            <span className={`rounded-full px-3 py-1 ${status.color}`}>
                                {status.label}
                            </span>

                        </div>

                    </div>

                </div>

            </div>

        </section>
    )
}
