import AreaChart from "@/components/areaChart";
import Cards from "@/components/cards";
import OSM from "@/components/OSM";

export default function Home() {
    return (
        <div className="grid grid-rows-[20%_80%] p-6 bg-[#0b121d] gap-6">
            <div className="flex flex-row gap-4">
                <Cards title="Total Medidores" value="12,234" icon="bx bx-bolt-circle" />
                <Cards title="Consumo kWh (hoy)" value="4.1M kWh" icon="bx bx-tachometer" />
                <Cards title="Alarmas Activas" value="15" icon="bx bx-bell" />
                <Cards title="Total Usuarios" value="1,234" icon="bx bx-user" />
            </div>
            <div className="w-full h-full p-4 grid grid-cols-[70%_30%] gap-4">
                <OSM />
                <section className="gap-4 flex flex-col">
                    <div className='w-full h-full bg-[#1a2537] p-2 rounded-lg flex flex-col gap-4 border border-gray-700 hover:bg-[#2e3b4e] transition-colors duration-200'>
                        <p className="text-lg font-bold">Consumo de Electricidad (kWh)</p>
                        <AreaChart />
                    </div>
                    <div className='w-full h-full bg-[#1a2537] p-2 rounded-lg flex flex-col gap-4 border border-gray-700 hover:bg-[#2e3b4e] transition-colors duration-200'>
                        <p className='text-lg font-bold'>Usuarios totales</p>
                        <AreaChart />
                    </div>
                </section>
            </div>
        </div>
    );
}