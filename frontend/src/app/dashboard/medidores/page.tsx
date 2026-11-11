import MetersBoard from '@/components/metersBoard'
import MetersData from '@/components/metersData'
import React from 'react'

export default function page() {
    return (
        <div className='grid grid-cols-2 p-4 gap-4 bg-[#0b121d]'>
            <MetersBoard />
            <MetersData />
        </div>
    )
}
