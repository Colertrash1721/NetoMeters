'use client'
import { dominicanTime } from '@/services/dominicanTime'

import { useState } from 'react'
import type { Meter } from '@/services/api'

interface MetersBoardProps {
    meters: Meter[]
    selectedMeter: Meter | undefined
    setSelectedMeter: (meter: Meter) => void
}

export default function MetersBoard({
    meters,
    selectedMeter,
    setSelectedMeter
}: MetersBoardProps) {

    const [searchTerm, setSearchTerm] = useState<string>('')

    const filteredMeters = meters.filter((meter) => {
        if (searchTerm === '') return true

        return (
            meter.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
            meter.code.toLowerCase().includes(searchTerm.toLowerCase())
        )
    })

    return (
        <section className='w-full h-full bg-[#07182e] rounded-lg p-4'>
            <div className="text-2xl flex gap-2 items-center text-gray-300 font-extralight mb-4">
                <i className="bx bx-laptop text-[#37a6a0]" />
                <h1 className='text-2xl'>Medidores</h1>
            </div>

            <div className='flex items-center w-full border border-gray-500 rounded-md gap-2 px-2'>
                <i className="bx bx-search text-[#37a6a0]" />

                <input
                    type="text"
                    value={searchTerm}
                    className='w-full outline-none p-2'
                    placeholder='Buscar por id o nombre...'
                    onChange={(e) => setSearchTerm(e.target.value)}
                />
            </div>

            <div className="w-full mt-4 border border-[#133766] rounded-md overflow-hidden">
                <table className='w-full'>
                    <thead className="border-0">
                        <tr className='bg-[#0c213b] text-gray-300 font-extralight tracking-wider'>
                            <th className='p-2'>ID</th>
                            <th className='p-2'>Nombre</th>
                            <th className='p-2'>Estado</th>
                            <th className='p-2'>Reporte / actividad</th>
                            <th className='p-2'>Último consumo</th>
                        </tr>
                    </thead>

                    <tbody>
                        {filteredMeters.map((meter) => (
                            <tr
                                key={meter.id}
                                className={`${
                                    selectedMeter?.id === meter.id
                                        ? 'bg-[#06324c] border border-[#07a0a7]'
                                        : 'border-b-[#153b69] border-b'
                                } text-gray-300 font-extralight hover:bg-[#06324c] cursor-pointer`}
                                onClick={() => setSelectedMeter(meter)}
                            >
                                <td className='p-2'>{meter.code}</td>
                                <td className='p-2'>{meter.name}</td>

                                <td className={`p-2 ${
                                    meter.status === 'Activo'
                                        ? 'text-green-500'
                                        : 'text-red-500'
                                }`}>
                                    <button className={`rounded-full py-2 px-6 ${
                                        meter.status === 'Activo'
                                            ? 'bg-[#05574d]'
                                            : 'bg-[#8e2136]'
                                    } text-white`}>
                                        {meter.status}
                                    </button>
                                </td>

                                <td className="p-2 text-xs">
                                    <div>Reporte · {meter.last_report_at ? dominicanTime(meter.last_report_at) : '—'}</div>
                                    <div className="mt-1 text-teal-200">Actividad · {meter.last_seen ? dominicanTime(meter.last_seen) : '—'}</div>
                                </td>
                                <td className='p-2'>{meter.consumeToday}</td>
                            </tr>
                        ))}

                        {filteredMeters.length === 0 && (
                            <tr>
                                <td colSpan={5} className='text-center text-gray-400 p-4'>
                                    No se encontraron medidores.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </section>
    )
}