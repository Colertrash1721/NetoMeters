'use client';

import { useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L, { LatLngTuple } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './OSM.css';


type Medidor = {
    id: string;
    position: LatLngTuple;
    estado: 'Activo' | 'Alerta';
    consumo: string;
    alerta: boolean;
};

const medidores: Medidor[] = [
    { id: 'NT-001', position: [18.4896, -69.9864], estado: 'Activo', consumo: '24.8 kWh', alerta: false },
    { id: 'NT-002', position: [18.4950, -69.9800], estado: 'Alerta', consumo: '58.2 kWh', alerta: true },
    { id: 'NT-003', position: [18.4820, -69.9920], estado: 'Activo', consumo: '19.4 kWh', alerta: false },
    { id: 'NT-004', position: [18.5000, -69.9950], estado: 'Alerta', consumo: '63.1 kWh', alerta: true },
];

function crearIcono(alerta: boolean) {
    const color = alerta ? '#f5b942' : '#20c9b7';

    return L.divIcon({
        className: 'medidor-icon-wrapper',
        html: `
            <div class="medidor-pin" style="--pin-color: ${color}">
                <span></span>
            </div>
        `,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        popupAnchor: [0, -12],
    });
}

function PopupMedidor({ medidor }: { medidor: Medidor }) {
    return (
        <div className="medidor-popup">
            <div className="popup-header">
                <div>
                    <span className="popup-caption">MEDIDOR INTELIGENTE</span>
                    <h3>{medidor.id}</h3>
                </div>

                <span className={`popup-status ${medidor.alerta ? 'warning' : ''}`}>
                    {medidor.estado}
                </span>
            </div>

            <div className="popup-divider" />

            <span className="popup-caption">Consumo registrado</span>
            <div className="popup-consumo">{medidor.consumo}</div>

            <div className="popup-footer">
                <span>Actualización en tiempo real</span>
                <span className="live-dot" />
            </div>
        </div>
    );
}

export default function OSM() {
    const [seleccionado, setSeleccionado] = useState<string | null>(null);
    return (
        <MapContainer
            center={[18.4896, -69.9864]}
            zoom={14}
            scrollWheelZoom
            className="osm-map"
        >
            <TileLayer
                attribution='&copy; OpenStreetMap contributors &copy; Stadia Maps'
                url="https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}.png"
                maxZoom={20}
            />

            {medidores.map((medidor) => (
                <Marker
                    key={medidor.id}
                    position={medidor.position}
                    icon={crearIcono(medidor.alerta)}
                    eventHandlers={{
                        click: () => setSeleccionado(medidor.id),
                    }}
                >
                    <Popup
                        className="medidor-popup-container"
                        closeButton={false}
                    >
                        <PopupMedidor medidor={medidor} />
                    </Popup>
                </Marker>
            ))}
        </MapContainer>
    );
}