'use client';
import { AreaChart, Area, CartesianGrid, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts'
import { useId } from 'react'

export default function ConsumptionChart({ data }: { data: { time: string; value: number }[] }) {
    const gradient = useId()
    if (!data.length) return <p className="text-sm text-slate-400">Sin lecturas para este servicio.</p>
    return (
        
            <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data}>
                    <CartesianGrid strokeDasharray="0 0" horizontal={true} vertical={false} strokeOpacity={0.2} />

                    <XAxis dataKey="time" />
                    <YAxis />

                    <Tooltip />
                    <defs>
                        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#37a6a0" stopOpacity={0.8} />
                            <stop offset="95%" stopColor="#37a6a0" stopOpacity={0.1} />
                        </linearGradient>
                    </defs>
                    <Area
                        type="monotone"
                        dataKey="value"
                        stroke="#37a6a0"
                        fill={`url(#${gradient})`}
                        offset="5%"
                        stopOpacity={0.25}
                    />
                </AreaChart>
            </ResponsiveContainer>
    )
}
