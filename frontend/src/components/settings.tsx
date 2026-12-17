'use client'
import { dominicanTime } from '@/services/dominicanTime'

import { useState, type FormEvent, type ReactNode } from 'react'
import DashboardPanel from './dashboardPanel'
import { RequestStatus, useIdentity } from './session'
import { api, useApi, type Company, type Meter, type User } from '@/services/api'
import { resources, type Resource } from '@/services/analysis'

const fieldClass = 'w-full rounded-lg border border-[#15365b] bg-[#0c213b] px-3 py-2 text-sm [color-scheme:dark]'
const button = 'rounded-lg border border-[#15365b] bg-[#124b68] px-3 py-2 text-sm'
const sections = [
    ['fleet', 'Inventario global', 'bx-devices'],
    ['general', 'General', 'bx-cog'], ['meters', 'Medidores', 'bx-tachometer'],
    ['alarms', 'Alarmas', 'bx-bell'], ['users', 'Usuarios', 'bx-group'],
    ['integration', 'Integraciones', 'bx-extension'], ['security', 'Seguridad', 'bx-shield'],
] as const
const roleLabels = { admin: 'Administrador', operator: 'Operador', viewer: 'Visualizador' }
const meterStates = { active: 'Activo', inactive: 'Inactivo', disconnected: 'Desconectado', error: 'Error' }

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid gap-1 text-sm">{label}{children}</label>
}
function Text({ name, label, value, type = 'text', required = true, minLength, maxLength = 200 }: {
    name: string; label: string; value?: string | number | null; type?: string; required?: boolean; minLength?: number; maxLength?: number
}) {
    return <Field label={label}><input name={name} type={type} defaultValue={value ?? ''} required={required}
        minLength={minLength} maxLength={maxLength} step={type === 'number' ? 'any' : undefined} className={fieldClass} /></Field>
}
function Options({ name, values, value }: { name: string; values: Record<string, string>; value?: string }) {
    return <select name={name} defaultValue={value} className={fieldClass}>
        {Object.entries(values).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
}
function useAction() {
    const [error, setError] = useState('')
    const [message, setMessage] = useState('')
    const [busy, setBusy] = useState(false)
    async function run(action: () => Promise<void>) {
        setError('')
        setMessage('')
        setBusy(true)
        try {
            await action()
        } catch (failure) {
            setError((failure as Error).message)
        } finally {
            setBusy(false)
        }
    }
    return { run, busy, setMessage, status: <>{error && <p role="alert" className="text-red-300">{error}</p>}
        {message && <output className="block break-all rounded bg-[#0c213b] p-3">{message}</output>}</> }
}

function General({ company, reload }: { company: Company; reload: () => void }) {
    const action = useAction()
    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const { name, tax_id, contact } = Object.fromEntries(form)
        void action.run(async () => {
            await api('/company', 'PUT', { name, tax_id: tax_id || null, contact, services: form.getAll('service'), settings: company.settings })
            reload()
            action.setMessage('Configuración guardada.')
        })
    }
    return <DashboardPanel title="Empresa y servicios" icon="bx-cog">
        <form onSubmit={save} className="grid max-w-2xl gap-4">
            <Text name="name" label="Nombre de empresa" value={company.name} />
            <Text name="tax_id" label="Identificación fiscal" value={company.tax_id} required={false} maxLength={80} />
            <Text name="contact" label="Información de contacto" value={company.contact} />
            <fieldset className="flex flex-wrap gap-4"><legend className="mb-2">Servicios habilitados</legend>
                {Object.entries(resources).map(([id, resource]) => <label key={id} className="flex gap-2">
                    <input type="checkbox" name="service" value={id} defaultChecked={company.services.includes(id as Resource)} />{resource.label}
                </label>)}</fieldset>
            <button className={button} disabled={action.busy}>Guardar empresa</button>
            {action.status}
        </form>
    </DashboardPanel>
}

function Users() {
    const result = useApi<User[]>('/users')
    const [selected, choose] = useState<User>()
    const action = useAction()
    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = event.currentTarget
        const data = Object.fromEntries(new FormData(form))
        void action.run(async () => {
            const response = await api<{ recovery_code?: string }>(selected ? `/users/${selected.id}` : '/users',
                selected ? 'PUT' : 'POST', selected ? { ...data, active: data.active === 'on' } : data)
            result.reload()
            choose(undefined)
            form.reset()
            action.setMessage(response.recovery_code ? `Entrega en privado el código de recuperación: ${response.recovery_code}` : 'Usuario actualizado.')
        })
    }
    function manage(user: User, recovery: boolean) {
        void action.run(async () => {
            if (recovery) {
                const response = await api<{ recovery_code: string }>(`/users/${user.id}/recovery`, 'POST')
                action.setMessage(`Código válido durante 30 minutos: ${response.recovery_code}`)
            } else {
                await api(`/users/${user.id}`, 'DELETE')
                result.reload()
                if (selected?.id === user.id) choose(undefined)
                action.setMessage('Acceso revocado.')
            }
        })
    }
    return <DashboardPanel title="Usuarios de la empresa" icon="bx-group">
        <div className="grid gap-4">
            {result.data ? <div className="grid gap-2">
                {result.data.map((user) => <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#15365b] p-3">
                    <span>{user.name} · {user.email} · {roleLabels[user.role as keyof typeof roleLabels]} · {user.active ? 'Activo' : 'Inactivo'}</span>
                    <div className="flex flex-wrap gap-2">
                        <button className={button} type="button" onClick={() => choose(user)}>Editar</button>
                        {user.active && <button className={button} type="button" disabled={action.busy} onClick={() => manage(user, true)}>Restablecer acceso</button>}
                        {user.active && <button className={button} type="button" disabled={action.busy} onClick={() => manage(user, false)}>Revocar</button>}
                    </div>
                </div>)}</div> : <RequestStatus {...result} />}
            <form key={selected?.id ?? 'new'} onSubmit={submit} className="grid max-w-2xl gap-3">
                <h3 className="font-semibold">{selected ? 'Editar usuario' : 'Crear usuario'}</h3>
                <Text name="name" label="Nombre" value={selected?.name} />
                <Text name="email" label="Correo electrónico" type="email" maxLength={254} value={selected?.email} />
                {!selected && <Text name="password" label="Contraseña inicial" type="password" minLength={12} maxLength={128} />}
                <Field label="Rol"><Options name="role" values={roleLabels} value={selected?.role ?? 'viewer'} /></Field>
                {selected && <label><input type="checkbox" name="active" defaultChecked={selected.active} /> Acceso activo</label>}
                <div className="flex gap-2">
                    <button className={button} disabled={action.busy}>{selected ? 'Guardar usuario' : 'Crear usuario'}</button>
                    {selected && <button type="button" className={button} onClick={() => choose(undefined)}>Cancelar</button>}
                </div>
            </form>
            {action.status}
        </div>
    </DashboardPanel>
}

function MeterForm({ company, selected, saved, cancel }: { company: Company; selected?: Meter; saved: () => void; cancel: () => void }) {
    const action = useAction()
    const detail = useApi<Meter>(selected ? `/meters/${selected.id}` : null)
    if (selected && !detail.data) return <RequestStatus {...detail} />
    const meter = detail.data
    const serviceOptions = [...new Set([...company.services, ...(meter ? [meter.service] : [])])]
    const enabled = Object.fromEntries(serviceOptions.map((service) => [service, resources[service].label]))
    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = event.currentTarget
        const data = Object.fromEntries(new FormData(form))
        void action.run(async () => {
            const response = await api<{ id: string; device_token?: string }>(selected ? `/meters/${selected.id}` : '/meters',
                selected ? 'PUT' : 'POST', {
                    ...data, source: data.source || null, latitude: data.latitude ? Number(data.latitude) : null,
                    longitude: data.longitude ? Number(data.longitude) : null, options: JSON.parse(String(data.options || '{}')),
                })
            saved()
            if (!selected) form.reset()
            action.setMessage(response.device_token ? `ID del medidor: ${response.id} · Token del dispositivo: ${response.device_token}` : 'Medidor actualizado.')
        })
    }
    function rotate() {
        if (!selected || !window.confirm('La credencial anterior dejará de funcionar. ¿Generar un token nuevo?')) return
        const id = selected.id
        void action.run(async () => {
            const response = await api<{ device_token: string }>(`/meters/${id}/credential`, 'POST')
            action.setMessage(`Token del dispositivo: ${response.device_token}`)
        })
    }
    return <form onSubmit={submit} className="grid gap-4">
        <h3 className="font-semibold">{selected ? 'Editar medidor' : 'Registrar medidor'}</h3>
        {meter && <p className="break-all text-sm text-slate-300">ID del medidor <code>{meter.id}</code></p>}
        <div className="grid gap-3 md:grid-cols-2">
            <Text name="name" label="Nombre" value={meter?.name} />
            <Text name="code" label="Código del dispositivo" value={meter?.code} maxLength={80} />
            <Field label="Servicio"><Options name="service" values={enabled} value={meter?.service} /></Field>
            <Text name="location" label="Ubicación o zona" value={meter?.location} />
            <Text name="latitude" label="Latitud (opcional)" type="number" value={meter?.latitude} required={false} />
            <Text name="longitude" label="Longitud (opcional)" type="number" value={meter?.longitude} required={false} />
            <Text name="installed_on" label="Fecha de instalación" type="date" value={meter?.installed_on} />
            <Field label="Estado"><Options name="status" values={meterStates} value={meter?.state} /></Field>
            <Text name="source" label="IP, CIDR o endpoint de origen (opcional)" value={meter?.source} maxLength={250} required={false} />
            <Field label="Configuración específica (JSON)"><textarea name="options" className={fieldClass} defaultValue={JSON.stringify(meter?.options ?? {})} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
            <button className={button} disabled={action.busy}>{selected ? 'Guardar medidor' : 'Registrar medidor'}</button>
            {selected && <><button type="button" className={button} onClick={rotate} disabled={action.busy}>Rotar credencial</button>
                <button type="button" className={button} onClick={cancel}>Cancelar</button></>}
        </div>
        {action.status}
    </form>
}

function Meters({ company }: { company: Company }) {
    const result = useApi<Meter[]>('/meters?include_disabled=true')
    const [selected, choose] = useState<Meter>()
    const action = useAction()
    function retire(meter: Meter) {
        if (!window.confirm(`¿Retirar ${meter.name} y revocar su credencial?`)) return
        void action.run(async () => {
            await api(`/meters/${meter.id}`, 'DELETE')
            if (selected?.id === meter.id) choose(undefined)
            result.reload()
            action.setMessage('Medidor retirado.')
        })
    }
    return <DashboardPanel title="Configuración de medidores" icon="bx-tachometer">
        <div className="grid gap-4">
            {result.data ? result.data.length ? result.data.map((meter) => <div key={meter.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#15365b] p-3">
                <span>{meter.name} · {meter.code} · {resources[meter.service].label} · {meter.location} · {meter.status}</span>
                <div className="flex gap-2"><button type="button" className={button} onClick={() => choose(meter)}>Editar</button>
                    <button type="button" className={button} disabled={action.busy} onClick={() => retire(meter)}>Retirar</button></div>
            </div>) : <p>Aún no hay medidores registrados.</p> : <RequestStatus {...result} />}
            {action.status}
            <MeterForm key={selected?.id ?? 'new'} company={company} selected={selected} saved={result.reload} cancel={() => choose(undefined)} />
        </div>
    </DashboardPanel>
}

type Rule = { id: string; kind: string; meter_id: string | null; measurement_type: string; limit: number }
const ruleLabels = { excess: 'Consumo excesivo', anomaly: 'Desviación de consumo (%)', offline: 'Sin comunicación (segundos)',
    above: 'Sobre el valor límite', below: 'Bajo el valor límite' }
const measurements = { consumption: 'Consumo', voltage: 'Voltaje', current: 'Corriente', power: 'Potencia',
    power_factor: 'Factor de potencia', flow: 'Caudal', pressure: 'Presión', temperature: 'Temperatura', humidity: 'Humedad' }

function Rules() {
    const rules = useApi<Rule[]>('/alert-rules')
    const meters = useApi<Meter[]>('/meters')
    const action = useAction()
    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const data = Object.fromEntries(new FormData(event.currentTarget))
        void action.run(async () => {
            await api('/alert-rules', 'POST', { ...data, meter_id: data.meter_id || null, limit: Number(data.limit) })
            rules.reload()
            action.setMessage('Regla guardada.')
        })
    }
    return <DashboardPanel title="Reglas de alarma" icon="bx-bell">
        <div className="grid gap-4">
            {rules.data ? rules.data.length ? rules.data.map((rule) => <div key={rule.id} className="flex items-center justify-between gap-3">
                <span>{ruleLabels[rule.kind as keyof typeof ruleLabels]} · {rule.limit} · {meters.data?.find(({ id }) => id === rule.meter_id)?.name ?? (rule.meter_id || 'Empresa')}</span>
                <button type="button" className={button} disabled={action.busy} onClick={() => void action.run(async () => {
                    await api(`/alert-rules/${rule.id}`, 'DELETE')
                    rules.reload()
                    action.setMessage('Regla eliminada.')
                })}>Eliminar</button>
            </div>) : <p>No hay reglas personalizadas.</p> : <RequestStatus {...rules} />}
            <form onSubmit={save} className="grid max-w-2xl gap-3">
                <Field label="Aplicar a"><Options name="meter_id" values={{ '': 'Toda la empresa', ...Object.fromEntries((meters.data ?? []).map(({ id, name }) => [id, name])) }} /></Field>
                <Field label="Regla"><Options name="kind" values={ruleLabels} /></Field>
                <Field label="Medición"><Options name="measurement_type" values={measurements} /></Field>
                <Text name="limit" label="Límite" type="number" />
                <button className={button} disabled={action.busy}>Crear regla</button>
                {action.status}
            </form>
        </div>
    </DashboardPanel>
}

export default function Settings() {
    const { user, refreshIdentity } = useIdentity()
    const company = useApi<Company>(user.role === 'admin' ? '/company' : null)
    const pending = useApi<Discovery[]>(company.data?.fleet_admin ? '/discoveries' : null, 300000)
    const [section, setSection] = useState<typeof sections[number][0]>('general')
    if (user.role !== 'admin') return <RequestStatus error={new Error('Acceso reservado a administradores.')} />
    if (!company.data) return <RequestStatus {...company} />
    return <div className="overflow-auto bg-[#0b121d] p-4 text-slate-100 md:p-5">
        <div className="mx-auto grid max-w-[1600px] gap-4">
            <header><h2 className="text-2xl font-semibold">Configuración</h2></header>
            <nav aria-label="Configuración" className="flex flex-wrap gap-2">
                {sections.filter(([id]) => id !== 'fleet' || company.data?.fleet_admin).map(([id, label, icon]) => <button key={id} type="button" aria-pressed={section === id}
                    className={`${button} ${section === id ? 'text-[#00c9c1]' : ''}`} onClick={() => setSection(id)}>
                    <i aria-hidden="true" className={`bx ${icon} mr-1`} />{label}{id === "fleet" && !!pending.data?.length && <span className="ml-2 text-amber-200">Pendientes · {pending.data.length}</span>}</button>)}
            </nav>
            {section === 'fleet' && company.data.fleet_admin && <Fleet pending={pending} />}
            {section === 'general' && <General company={company.data} reload={() => { company.reload(); refreshIdentity() }} />}
            {section === 'users' && <Users />}
            {section === 'meters' && <Meters company={company.data} />}
            {section === 'alarms' && <Rules />}
            {section === 'integration' && <DashboardPanel title="Integración HTTP" icon="bx-extension">
                <p>Envía lecturas mediante <code>POST /api/telemetry</code> al puerto de la API. La sección Medidores genera una credencial individual y permite registrar la IP o el endpoint de origen.</p>
            </DashboardPanel>}
            {section === 'security' && <DashboardPanel title="Recuperación de acceso" icon="bx-shield">
                <p>Guarda tu código de recuperación en un lugar seguro. Un administrador puede emitir códigos temporales y revocar sesiones en Usuarios.</p>
            </DashboardPanel>}
        </div>
    </div>
}

type Inventory = {
    meters: (Meter & { company_id: string; assignee_id: string | null })[]
    companies: Company[]
    users: (User & { company_id: string })[]
}

type Discovery = {code:string; source:string; last_seen:string; total:number}

function Fleet({pending}:{pending:ReturnType<typeof useApi<Discovery[]>>}) {
    const inventory = useApi<Inventory>('/fleet', 300000)
    const [search, setSearch] = useState('')
    const data = inventory.data
    if (!data) return <RequestStatus {...inventory} />
    const rows = data.meters.filter(m => [m.name, m.code, m.location,
        data.companies.find(c => c.id === m.company_id)?.name,
        data.users.find(u => u.id === m.assignee_id)?.email
    ].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    return <DashboardPanel title="Inventario global" icon="bx-devices">
        <section className="mb-4 rounded-lg border border-teal-800 p-4">
            <h3 className="font-semibold text-teal-300">Detectados sin registrar · Gas UDP</h3>
            <p className="text-sm text-slate-300">Se actualiza cada 5 minutos. Comprueba el número y el origen antes de registrar.</p>
            {pending.error && <RequestStatus error={pending.error} />}
            {pending.data?.length===0 && <p>No hay medidores pendientes.</p>}
            {pending.data?.map(item=><DiscoveryForm key={item.code} item={item} companies={data.companies}
                reload={()=>{pending.reload();inventory.reload()}} />)}
        </section>
        <p>La empresa controla el acceso. El responsable es un usuario de esa empresa y conserva los permisos de su rol.</p>
        <div className="my-3 flex gap-3">
            <input aria-label="Buscar dispositivo" placeholder="Código, nombre, ubicación, empresa o correo" className={fieldClass+' flex-1 min-w-0'}
                value={search} onChange={e=>setSearch(e.target.value)} />
            <button className={button} onClick={()=>{inventory.reload();pending.reload()}}>Actualizar</button>
        </div>
        <p>{rows.length} de {data.meters.length} dispositivos</p>
        {rows.map(m=><AssignmentRow key={[m.id,m.company_id,m.assignee_id].join(':')} m={m} data={data} reload={inventory.reload}/>)}
    </DashboardPanel>
}

function AssignmentRow({m,data,reload}:{m:Inventory['meters'][number];data:Inventory;reload:()=>void}) {
    const [company,setCompany]=useState(m.company_id)
    const [owner,setOwner]=useState(m.assignee_id || '')
    const action=useAction()
    const target=data.companies.find(c=>c.id===company)
    const current=data.companies.find(c=>c.id===m.company_id)
    const responsible=data.users.find(u=>u.id===m.assignee_id)
    function save() {
        if (company!==m.company_id && !window.confirm('¿Transferir '+m.code+' a '+target?.name+' con todo su historial de lecturas, alarmas y comandos? La empresa anterior perderá acceso. Se revocará la credencial HTTP y se borrarán las opciones personalizadas.')) return
        void action.run(async()=>{
            await api('/fleet/'+m.id,'PUT',{previous_company:m.company_id,previous_user:m.assignee_id,company_id:company,assignee_id:owner||null})
            reload()
        })
    }
    return <article className="my-3 grid gap-2 rounded-lg border border-slate-700 p-4">
        <h3 className="font-semibold text-teal-300">{m.code} · {m.name} · {m.status}</h3>
        <p>{current?.name} · {responsible?.email || (m.assignee_id?'Usuario inactivo':'Sin responsable')}</p>
        <p className="text-sm text-slate-300">{m.location} · Última actividad {m.last_seen?dominicanTime(m.last_seen):'sin datos'}</p>
        <div className="grid items-end gap-2 md:grid-cols-[1fr_1fr_auto]">
            <Field label="Empresa"><select className={fieldClass} value={company} onChange={e=>{setCompany(e.target.value);setOwner('')}}>
                {data.companies.map(c=><option key={c.id} value={c.id} disabled={!c.active||!c.services.includes(m.service)}>{c.name} · {c.id.slice(0,8)}</option>)}
            </select></Field>
            <Field label="Responsable"><select className={fieldClass} value={owner} onChange={e=>setOwner(e.target.value)}>
                <option value="">Sin responsable</option>
                {data.users.filter(u=>u.company_id===company).map(u=><option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}
            </select></Field>
            <button className={button+' disabled:opacity-50'} disabled={action.busy||(company===m.company_id && owner===(m.assignee_id||''))} onClick={save}>Guardar asignación</button>
        </div>
        {action.status}
    </article>
}

function DiscoveryForm({item,companies,reload}:{item:Discovery;companies:Company[];reload:()=>void}) {
    const action=useAction()
    function register(event:FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const body=Object.fromEntries(new FormData(event.currentTarget))
        void action.run(async()=>{
            await api('/discoveries/'+item.code,'POST',{...body,source:item.source})
            reload()
        })
    }
    return <details className="mt-3 rounded-lg bg-[#0c213b] p-3">
        <summary className="cursor-pointer font-semibold">{item.code} · Registrar medidor</summary>
        <p className="my-2 text-sm">Último reporte {dominicanTime(item.last_seen)} · Acumulado {item.total} L · IP de origen {item.source}</p>
        <form onSubmit={register} className="grid gap-3 md:grid-cols-2">
            <Text name="name" label="Nombre" value={'Gas '+item.code}/>
            <Text name="location" label="Ubicación"/>
            <Field label="Empresa"><select required className={fieldClass} defaultValue="" name="company_id">
                <option value="" disabled>Selecciona una empresa con gas</option>
                {companies.filter(c=>c.active&&c.services.includes('gas')).map(c=><option key={c.id} value={c.id}>{c.name} · {c.id.slice(0,8)}</option>)}
            </select></Field>
            <button className={button+' self-end'} disabled={action.busy}>Registrar medidor</button>
            <p className="text-sm md:col-span-2">Se usará la IP indicada para validar los reportes y el acumulado como lectura inicial. Después podrás asignar un responsable.</p>
            {action.status}
        </form>
    </details>
}
