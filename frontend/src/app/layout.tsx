import type { Metadata } from 'next'
import '@fontsource-variable/montserrat'
import 'boxicons/css/boxicons.min.css'
import './globals.css'

export const metadata: Metadata = {
    title: 'NetoMeters',
    description: 'Monitoreo y gestión de medidores de electricidad, agua y gas.',
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
    return <html lang="es-DO" className="h-full antialiased">
        <body className="flex min-h-full flex-col" style={{ fontFamily: '"Montserrat Variable", sans-serif' }}>{children}</body>
    </html>
}
