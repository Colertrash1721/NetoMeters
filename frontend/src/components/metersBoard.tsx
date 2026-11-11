'use client'
import { useEffect, useState } from "react"

const Data = [
    {
        id: 1,
        name: 'NT-001',
        status: 'Activo',
        lastLecture: '2024-06-01 10:00:00',
        consumeToday: '24.8 kWh',
        location: '18.4896, -69.9864',
        voltage: '220V',
        current: '10A',
        power: '2.2 kW',
        temperature: '25°C',
        humidity: '60%',
        instlationDate: '2023-01-15',
        datas: [
            { timestamp: '2024-06-01 10:00:00', value: 24.8 },
            { timestamp: '2024-06-01 09:00:00', value: 23.5 },
            { timestamp: '2024-06-01 08:00:00', value: 22.1 },
        ],
    },
    {
        id: 2,
        name: 'NT-002',
        status: 'Alerta',
        lastLecture: '2024-06-01 10:00:00',
        consumeToday: '58.2 kWh',
        location: '18.4950, -69.9800',
        voltage: '220V',
        current: '15A',
        power: '3.3 kW',
        temperature: '30°C',
        humidity: '55%',
        instlationDate: '2023-02-20',
        datas: [
            { timestamp: '2024-06-01 10:00:00', value: 58.2 },
            { timestamp: '2024-06-01 09:00:00', value: 57.1 },
            { timestamp: '2024-06-01 08:00:00', value: 56.5 },
        ],
    },
    {
        id: 3,
        name: 'NT-003',
        status: 'Activo',
        lastLecture: '2024-06-01 10:00:00',
        consumeToday: '19.4 kWh',
        location: '18.4820, -69.9920',
        voltage: '220V',
        current: '8A',
        power: '1.8 kW',
        temperature: '28°C',
        humidity: '65%',
        instlationDate: '2023-03-10',
        datas: [
            { timestamp: '2024-06-01 10:00:00', value: 19.4 },
            { timestamp: '2024-06-01 09:00:00', value: 18.9 },
            { timestamp: '2024-06-01 08:00:00', value: 18.2 },
        ],
    },
    {
        id: 4,
        name: 'NT-004',
        status: 'Alerta',
        lastLecture: '2024-06-01 10:00:00',
        consumeToday: '63.1 kWh',
        location: '18.5000, -69.9950',
        voltage: '220V',
        current: '20A',
        power: '4.4 kW',
        temperature: '32°C',
        humidity: '50%',
        instlationDate: '2023-04-05',
        datas: [
            { timestamp: '2024-06-01 10:00:00', value: 63.1 },
            { timestamp: '2024-06-01 09:00:00', value: 62.5 },
            { timestamp: '2024-06-01 08:00:00', value: 61.8 },
        ],
    }
]

export default function MetersBoard() {
    const [searchTerm, setsearchTerm] = useState<string | number>('')
    const [IDmeterClicked, setIDMeterClicked] = useState<number>(1)

    useEffect(() => {
        console.log(searchTerm)
    }, [searchTerm])

    useEffect(() => {
        console.log(IDmeterClicked)
    }, [IDmeterClicked])

    return (
        <section className='w-full h-full bg-[#07182e] rounded-lg p-4'>
            <div className="text-2xl flex gap-2 items-center text-gray-300 font-extralight mb-4">
                <i className="bx bx-laptop text-[#37a6a0]" />
                <h1 className='text-2xl'>Medidores</h1>
            </div>
            <div className='flex items-center w-full border border-gray-500 rounded-md gap-2 px-2'>
                <i className="bx bx-search text-[#37a6a0]" />
                <input type="text" className='w-full outline-none p-2' placeholder='Buscar por id o nombre...' onChange={(e) => setsearchTerm(e.target.value)} />
            </div>
            <div className="w-full mt-4 border border-[#133766] rounded-md overflow-hidden">
                <table className='w-full'>
                    <thead className="border-0">
                        <tr className='bg-[#0c213b] text-gray-300 font-extralight tracking-wider'>
                            <th className='p-2'>ID</th>
                            <th className='p-2'>Nombre</th>
                            <th className='p-2'>Estado</th>
                            <th className='p-2'>Última Lectura</th>
                            <th className='p-2'>Consumo Hoy</th>
                        </tr>
                    </thead>
                    <tbody>
                        {Data.filter((meter) => {
                            if (searchTerm === '') return true
                            return meter.name.toLowerCase().includes(searchTerm.toString().toLowerCase()) || meter.id.toString().includes(searchTerm.toString().toLowerCase())
                        }).map((meter) => (
                            <tr key={meter.id} className={`${IDmeterClicked === meter.id ? 'bg-[#06324c] border border-[#07a0a7]' : 'border-b-[#153b69] border-b'}  text-gray-300 font-extralight hover:bg-[#06324c] cursor-pointer`} onClick={() => setIDMeterClicked(meter.id)}>
                                <td className='p-2'>{meter.id}</td>
                                <td className='p-2'>{meter.name}</td>
                                <td className={`p-2 ${meter.status === 'Activo' ? 'text-green-500' : 'text-red-500'}`}><button className={`rounded-full py-2 px-6 ${meter.status === 'Activo' ? 'bg-[#05574d]' : 'bg-[#8e2136]'} text-white`}>{meter.status}</button></td>
                                <td className='p-2'>{meter.lastLecture}</td>
                                <td className='p-2'>{meter.consumeToday}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section >
    )
}
