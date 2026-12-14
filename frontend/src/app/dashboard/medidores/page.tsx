'use client'

import MetersBoard from '@/components/metersBoard'
import MetersData from '@/components/metersData'
import { RequestStatus } from '@/components/session'
import { useApi, type Meter } from '@/services/api'
import { useState } from 'react'

export default function MetersPage() {
    const [selected, setSelected] = useState('')
    const result = useApi<Meter[]>('/meters', 30000)
    if (!result.data) return <RequestStatus {...result} />
    const meter = result.data.find(({ id }) => id === selected) ?? result.data[0]
    return <div className="grid content-start gap-4 overflow-auto bg-[#0b121d] p-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <MetersBoard meters={result.data} selectedMeter={meter} setSelectedMeter={(item) => setSelected(item.id)} />
        {meter && <MetersData key={meter.id} meter={meter} />}
    </div>
}
