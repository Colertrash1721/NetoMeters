'use client';
import { AreaChart, Area, CartesianGrid, XAxis, YAxis, createHorizontalChart, ResponsiveContainer, Tooltip } from 'recharts'
import React from 'react'

const data = [
    { mes: "Enero", ventas: 400 },
    { mes: "Febrero", ventas: 700 },
    { mes: "Marzo", ventas: 500 },
    { mes: "Abril", ventas: 900 },
    { mes: "Mayo", ventas: 650 },
    { mes: "Junio", ventas: 1100 },
];

export default function areaChart() {
    return (
        
            <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data}>
                    <CartesianGrid strokeDasharray="0 0" horizontal={true} vertical={false} strokeOpacity={0.2} />

                    <XAxis dataKey="mes" />
                    <YAxis />

                    <Tooltip />
                    <defs>
                        <linearGradient id="colorElectricity" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#37a6a0" stopOpacity={0.8} />
                            <stop offset="95%" stopColor="#37a6a0" stopOpacity={0.1} />
                        </linearGradient>
                    </defs>
                    <Area
                        type="monotone"
                        dataKey="ventas"
                        stroke="#37a6a0"
                        fill="url(#colorElectricity)"
                        offset="5%"
                        stopOpacity={0.25}
                    />
                </AreaChart>
            </ResponsiveContainer>
    )
}
