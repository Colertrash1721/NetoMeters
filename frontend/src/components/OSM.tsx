'use client';

import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L, { LatLngTuple } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './OSM.css';


type Medidor = {
    id: string;
    position: LatLngTuple;
    estado: string;
    consumo: string;
    alerta: boolean;
};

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
                <span>Último consumo registrado</span>
                <span className="live-dot" />
            </div>
        </div>
    );
}

export default function OSM({ medidores }: { medidores: Medidor[] }) {
    if (!medidores.length) return <p className="rounded-lg bg-[#1a2537] p-4 text-slate-300">Sin medidores con coordenadas registradas.</p>;
    return (
        <MapContainer
            center={medidores[0].position}
            zoom={14}
            scrollWheelZoom
            className="osm-map"
        >
            <TileLayer
                attribution='&copy; OpenStreetMap contributors'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                maxZoom={20}
            />

            {medidores.map((medidor) => (
                <Marker
                    key={medidor.id}
                    position={medidor.position}
                    icon={crearIcono(medidor.alerta)}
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