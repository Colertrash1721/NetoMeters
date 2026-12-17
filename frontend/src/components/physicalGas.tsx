'use client'
import { dominicanTime } from '@/services/dominicanTime'
import GasCredit from './gasCredit'
import { useEffect, useRef, useState } from 'react'
import { api, useApi, type Meter } from '@/services/api'
import { labels, preview, type Operation } from '@/services/gasPreview'
import { exchange, selectPort, type Settings } from '@/services/gasSerial'

const names = {report:'Estado y consumo', purchase:'Volumen comprado', policy:'Eventos de válvula',period:'Intervalo de reporte',window:'Horario de reporte',firmware:'Versión de firmware',clock:'Reloj del medidor',pulse:'Coeficiente de pulso'}
const states = { cancelled:'Cancelada', waiting:'En espera del próximo reporte', sent:'Enviada · esperando respuesta', answered:'Respuesta recibida', timeout:'Sin respuesta en 20 s', expired:'Caducó sin envío' }
type Query = {id:string; fid:number; kind:keyof typeof names; status:keyof typeof states; requested:string; sent:string|null; received:string|null; result:Record<string,number|string>|null}
type Link = { pending:Query[]; linked:boolean; query:Query|null; history?:Query[] }
const units:Record<string,string> = {period_min:'Intervalo (min)',start_hour:'Hora inicial',end_hour:'Hora final',firmware:'Firmware',device_time:'Reloj del equipo',unit_volume:'Coeficiente de pulso',battery_v:'Batería (V)',rssi:'Señal (dBm)',snr:'SNR (dB)',purchase_l:'Compra (L)',total_l:'Acumulado (L)',status:'Estado',alarm:'Alarma',open_mask:'Máscara de apertura',close_mask:'Máscara de cierre'}
const field='block mt-1 w-full rounded border border-slate-600 bg-[#0c213b] p-2'
const button='rounded bg-teal-700 px-3 py-2 font-semibold text-white disabled:opacity-50'

export default function PhysicalGas({meter}:{meter:Meter}) {
    const path='/meters/'+meter.id+'/gas-query'
    const link=useApi<Link>(path,5000)
    const q=link.data?.query
    const [kind,setKind]=useState<keyof typeof names>('report')
    const [busy,setBusy]=useState(false)
    const [msg,setMsg]=useState('')
    const [snapshot,setSnapshot]=useState<Settings>()
    const [op,setOp]=useState<Operation>('adjust')
    const [value,setValue]=useState('')
    const token=useRef<HTMLInputElement>(null)
    const mounted=useRef(true)
    useEffect(()=>{ mounted.current=true; return ()=>{mounted.current=false} },[])
    const planned=preview(op,value,snapshot?.adjust)
    async function run(task:()=>Promise<void>) {
        if (busy) return
        setBusy(true); setMsg('')
        try { await task() } catch(e) { setMsg(e instanceof Error ? e.message : 'Error de comunicación') }
        finally { setBusy(false) }
    }
    async function local(write:boolean) {
        const before=snapshot
        const secret=token.current?.value || ''
        if(token.current) token.current.value=''
        if(write && (!before || !planned || !secret)) throw Error('Consulta el equipo y completa los datos.')
        const port=await selectPort()
        const access=await api<Meter>(path.replace('/gas-query',''))
        const role=await api<{user:{role:string}}>('/auth/me')
        if (role.user.role!=='admin' || access.code!==meter.code || access.state==='inactive' || access.service!=='gas') throw Error('Comprueba el equipo y tus permisos.')
        if (write && !window.confirm('Cambio físico en '+meter.code+' · '+labels[op]+' · '+planned?.command+
            (planned?.total!=null ? ' · Compra prevista '+planned.total+' L' : '')+
            '. Puede afectar el suministro. ¿Confirmas una sola ejecución?')) return
        setSnapshot(undefined)
        const after=await exchange(port,meter.code,write && before ? {op,value,token:secret,before} : undefined,()=>mounted.current)
        setSnapshot(after); setValue('')
        setMsg(write?'Cambio verificado al volver a consultar el medidor.':'Lectura directa verificada por número de equipo.')
    }
    return <details className="mt-4 border-t border-slate-700 pt-3">
        <summary className="cursor-pointer font-semibold text-teal-300">Comunicación física · Gas</summary>
        <div className="mt-3 grid gap-3">
            <GasCredit meter={meter}/>
            <h4 className="font-semibold">Consulta remota por UDP</h4>
            <p>Las consultas esperan en cola sin caducar. Se envía una por reporte válido, normalmente cada 24 h. Las operaciones físicas autorizadas tienen prioridad.</p>
            {!!link.data?.pending.length && <ol>En cola
                {link.data.pending.map((item,index)=><li key={item.id}>{index+1}. {names[item.kind]} <button className="text-teal-300" disabled={busy}
                    onClick={()=>run(async()=>{await api(path+'/'+item.id+'/cancel','POST'); link.reload()})}>Cancelar</button></li>)}
            </ol>}
            <label>Consulta<select className={field} value={kind} onChange={e=>setKind(e.target.value as keyof typeof names)}>
                {Object.entries(names).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>
            <button className={button} disabled={busy||!link.data?.linked||link.data?.pending.some(item=>item.kind===kind)} onClick={()=>run(async()=>{
                await api(path,'POST',{kind}); link.reload(); setMsg('Consulta solicitada.')
            })}>Solicitar al medidor</button>
            {link.error && <p>{link.error.message}</p>}
            {link.data && !link.data.linked && <p>Sin ruta UDP configurada.</p>}
            {q && <Result item={q}/>}
            {!!link.data?.history?.length && <details>
                <summary className="cursor-pointer text-teal-300">Consultas anteriores ({link.data.history.length})</summary>
                {link.data.history.map(item => <Result key={item.id} item={item}/>)}
            </details>}
            <h4 className="border-t border-slate-700 pt-3 font-semibold">Puerto serie local · AT</h4>
            <p>Usa Chrome o Edge con el adaptador del equipo conectado a esta PC. Se verifica el código {meter.code} antes de operar.</p>
            <button className={button} disabled={busy} onClick={()=>run(()=>local(false))}>Consultar equipo por puerto serie</button>
            {snapshot && <>
                <div className="rounded bg-[#102940] p-3">Comprado {snapshot.adjust} L · Sobregiro {snapshot.overdraft} L · Alerta {snapshot.warn} L<br/>
                    Prepago {snapshot.prepaid?'sí':'no'} · Marca de deuda {snapshot.flag?'sí':'no'} · Cierre por deuda {snapshot.close?'sí':'no'}</div>
                <details><summary className="cursor-pointer text-amber-300">Cambiar parámetros físicos</summary>
                    <div className="grid gap-3 py-3">
                        <p>Solo personal autorizado. Un cambio puede afectar el suministro. El permiso del fabricante puede seguir activo en el equipo durante 10 minutos.</p>
                        <label>Operación<select disabled={busy} className={field} value={op} onChange={e=>{setOp(e.target.value as Operation);setValue('')}}>
                            {Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
                        </select></label>
                        {['adjust','warn','overdraft'].includes(op)&&<label>Litros enteros<input disabled={busy} className={field} value={value} onChange={e=>setValue(e.target.value)}/></label>}
                        {planned ? <p>{planned.command} {planned.total!=null && '· Compra prevista '+planned.total+' L'}</p> : <p>Revisa la cantidad y el saldo de compra.</p>}
                        <label>Token del fabricante · solo local<input ref={token} type="password" autoComplete="off" className={field}/></label>
                        <button disabled={busy||!planned} className={button} onClick={()=>run(()=>local(true))}>Revisar cambio físico</button>
                    </div>
                </details>
            </>}
            <div role="status" className="text-amber-200">{busy?'Procesando…':msg}</div>
        </div>
    </details>
}

function Result({item}: {item:Query}) {
    const r=item.result
    const duration=item.received && item.sent ? (Date.parse(item.received)-Date.parse(item.sent))/1000 : null
    const alarms=['Batería baja','Flujo inverso','Válvula','Interferencia magnética','Saldo agotado','Reservado','Tapa abierta','Exceso de flujo']
    return <div className="mt-2 rounded-lg border border-slate-700 bg-[#102940] p-3">
        <div className="flex flex-wrap justify-between gap-1"><b>{names[item.kind]}</b><span className="text-xs text-slate-300">FID {item.fid}</span></div>
        <p className={item.received ? 'text-teal-300' : 'text-amber-200'}>{states[item.status]}{duration!=null && ' · '+duration.toFixed(2)+' s'}</p>
        <div className="mb-2 text-xs text-slate-300">{item.received?'Recibida':item.sent?'Enviada':'Solicitada'} · {dominicanTime(item.received||item.sent||item.requested)}</div>
        {r && <dl className="grid grid-cols-2 gap-2">
            {Object.entries(r).map(([k,v])=>{
                let label=units[k]||k, value=String(v)
                if(k==='status'){label='Válvula'; value=['Abierta','Cerrada','Sin definir','Anómala'][Number(v)&3]}
                if(k==='alarm')value=alarms.filter((_,i)=>Number(v)&(1<<i)).join(', ')||'Sin alarmas'
                if (k==='open_mask' || k==='close_mask') {
                    const events=['Batería baja','','Deuda','Interferencia magnética','','Compartimento de batería','Tapa abierta','Exceso de flujo']
                    const enabled=events.filter((text,i)=>text && (Number(v)&(1<<i)))
                    label=k==='open_mask'?'Eventos de apertura':'Eventos de cierre'
                    value=(enabled.join(' · ')||'Ningún evento conocido')+' (máscara '+v+')'
                }
                return <div key={k}><dt className="text-xs text-slate-400">{label}</dt><dd>{value}</dd></div>
            })}
            {typeof r.purchase_l==='number' && typeof r.total_l==='number' && <div><dt className="text-xs text-slate-400">Saldo calculado</dt><dd>{r.purchase_l-r.total_l} L</dd></div>}
        </dl>}
    </div>
}
