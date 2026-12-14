'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/services/api'
import { resources } from '@/services/analysis'

const fields = {
    company: ['Empresa', 'text', 'organization'],
    tax_id: ['Identificación fiscal (opcional)', 'text', 'off'],
    name: ['Nombre del administrador', 'text', 'name'],
    contact: ['Información de contacto', 'text', 'tel'],
    email: ['Correo electrónico', 'email', 'email'],
    password: ['Contraseña', 'password', 'current-password'],
    confirm_password: ['Confirmar contraseña', 'password', 'new-password'],
    code: ['Código de recuperación', 'text', 'off'],
} as const

export default function AuthForm({ register = false }: { register?: boolean }) {
    const router = useRouter()
    const [recover, setRecover] = useState(false)
    const [code, setCode] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const title = register ? 'Registrar empresa' : recover ? 'Recuperar contraseña' : 'Iniciar sesión'
    const visible: (keyof typeof fields)[] = register ? ['company', 'tax_id', 'name', 'contact', 'email', 'password', 'confirm_password']
        : recover ? ['code', 'password', 'confirm_password'] : ['email', 'password']

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const data = Object.fromEntries(form)
        if ((register || recover) && data.password !== data.confirm_password) {
            setError('Las contraseñas no coinciden.')
            return
        }
        delete data.remember
        delete data.services
        if (recover) delete data.confirm_password
        setBusy(true)
        setError('')
        try {
            const body = register ? { ...data, services: form.getAll('services') }
                : recover ? data : { ...data, remember: form.has('remember') }
            const result = await api<{ recovery_code?: string }>(`/auth/${register ? 'register' : recover ? 'recover' : 'login'}`, 'POST', body)
            if (result.recovery_code) setCode(result.recovery_code)
            else router.replace('/dashboard')
        } catch (failure) {
            setError((failure as Error).message)
        } finally {
            setBusy(false)
        }
    }

    if (code) return <div className="grid gap-4">
        <h1 className="tittle2">{register ? 'Empresa registrada' : 'Contraseña actualizada'}</h1>
        <p>Guarda este código de un solo uso en un lugar seguro para recuperar tu acceso.</p>
        <output className="break-all rounded bg-[#0b2e4e] p-3 font-mono">{code}</output>
        <button type="button" className="rounded bg-[#00b0a5] p-2 text-white" onClick={() => {
            if (register) router.replace('/dashboard')
            else { setCode(''); setRecover(false) }
        }}>{register ? 'Abrir tablero' : 'Volver a iniciar sesión'}</button>
    </div>

    return <div className="grid gap-3">
        <h1 className="tittle2 text-[#c4e2f3]">{title}</h1>
        <form key={title} onSubmit={submit} className="grid gap-2">
            {visible.map((key) => {
                const [label, type, complete] = fields[key]
                return <label key={key} className="grid gap-1 text-sm">{label}
                    <input name={key} type={type} required={key !== 'tax_id'} maxLength={key === 'email' ? 254 : type === 'password' ? 128 : key === 'tax_id' ? 80 : 200}
                        minLength={type === 'password' && (register || recover) ? 12 : undefined}
                        autoComplete={key === 'password' && (register || recover) ? 'new-password' : complete}
                        className="inputs w-full rounded bg-[#0b2e4e] p-2" />
                </label>
            })}
            {register && <fieldset className="flex flex-wrap gap-3 text-sm"><legend>Servicios</legend>
                {Object.entries(resources).map(([id, resource]) => <label key={id} className="flex gap-1">
                    <input type="checkbox" name="services" value={id} defaultChecked={id === 'electricity'} />{resource.label}
                </label>)}</fieldset>}
            {!register && !recover && <div className="flex flex-wrap justify-between gap-2 text-sm text-[#00b0a5]">
                <label><input type="checkbox" name="remember" /> Recordarme</label>
                <button type="button" onClick={() => { setRecover(true); setError('') }}>¿Olvidaste tu contraseña?</button>
            </div>}
            {recover && <p className="text-sm">Usa tu código de recuperación o solicita uno al administrador de tu empresa.</p>}
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <button disabled={busy} className="mt-2 rounded-lg bg-[#00b0a5] p-2 text-white disabled:opacity-60">
                {busy ? 'Procesando…' : register ? 'Crear cuenta' : recover ? 'Cambiar contraseña' : title}
            </button>
            {recover && <button type="button" className="text-[#00b0a5]" onClick={() => { setRecover(false); setError('') }}>Volver</button>}
        </form>
    </div>
}
