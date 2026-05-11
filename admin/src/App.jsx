import { useState, useEffect, useRef, useCallback } from 'react'
import { MapContainer, TileLayer, Marker, Popup, useMap, Circle } from 'react-leaflet'
import L from 'leaflet'
import { io } from 'socket.io-client'
import 'leaflet/dist/leaflet.css'

delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

const onlineIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
})
const offlineIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-grey.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
})

const SERVER_URL = import.meta.env.VITE_SERVER_URL || window.location.origin

// ─── REVERSE GEOCODING (Nominatim - OpenStreetMap, gratuito) ─────────────────
const geocodeCache = new Map() // "lat,lng" -> address object
const geocodeQueue = []
let geocodeRunning = false

function formatAddress(addr, placeName) {
  if (!addr) return null

  const road = addr.road || addr.pedestrian || addr.footway || addr.cycleway || addr.path || addr.highway || ''
  const houseNumber = addr.house_number || ''
  const suburb = addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || ''
  const city = addr.city || addr.town || addr.village || addr.municipality || ''
  const state = addr.state || ''
  const stateCode = (addr.state_code || '').replace('BR-', '').toUpperCase()
  const postcode = addr.postcode || ''
  const country = addr.country || ''

  // Monta rua com número:
  // - Se tem número exato: "Av. Paulista, 1578"
  // - Se não tem número mas tem nome do lugar (ex: shopping, prédio): mostra o nome
  // - Se não tem nada: só a rua
  let streetLine = ''
  let numberLabel = ''

  if (houseNumber) {
    streetLine = road ? `${road}, ${houseNumber}` : houseNumber
    numberLabel = 'exato'
  } else if (placeName && placeName !== road) {
    streetLine = road ? `${road} (próx. a ${placeName})` : placeName
    numberLabel = 'aproximado'
  } else {
    streetLine = road
    numberLabel = ''
  }

  const fullParts = [
    streetLine,
    suburb,
    city,
    stateCode ? `${state} (${stateCode})` : state,
    postcode ? `CEP ${postcode}` : '',
    country,
  ].filter(Boolean)

  return {
    street: streetLine,
    houseNumber,
    numberLabel,
    suburb,
    city,
    state,
    stateCode,
    postcode,
    country,
    full: fullParts.join(', '),
  }
}

async function fetchGeocode(lat, lng) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`
  if (geocodeCache.has(key)) return geocodeCache.get(key)

  try {
    // zoom=18 = nível de edificação (máximo detalhe, retorna número quando disponível)
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&addressdetails=1&zoom=18&namedetails=1&accept-language=pt-BR`,
      { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } }
    )
    const data = await res.json()
    const parsed = formatAddress(data.address, data.name)
    geocodeCache.set(key, parsed)
    return parsed
  } catch {
    return null
  }
}

// Rate limit: 1 req/s (Nominatim policy)
function enqueueGeocode(lat, lng, callback) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`
  if (geocodeCache.has(key)) { callback(geocodeCache.get(key)); return }

  // Evita duplicados na fila
  if (geocodeQueue.find(q => q.key === key)) return
  geocodeQueue.push({ key, lat, lng, callback })

  if (!geocodeRunning) processQueue()
}

async function processQueue() {
  if (geocodeQueue.length === 0) { geocodeRunning = false; return }
  geocodeRunning = true
  const { lat, lng, callback } = geocodeQueue.shift()
  const result = await fetchGeocode(lat, lng)
  callback(result)
  setTimeout(processQueue, 1100) // 1 req/s
}

// ─── COPIAR PARA ÁREA DE TRANSFERÊNCIA ───────────────────────────────────────
function CopyButton({ text }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = (e) => {
    e.stopPropagation()
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <button
      onClick={handleCopy}
      title="Copiar endereço"
      style={{
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '4px 10px', borderRadius: '6px', border: 'none',
        background: copied ? '#052e16' : '#1e3a5f',
        color: copied ? '#4ade80' : '#60a5fa',
        fontSize: '11px', fontWeight: '600', cursor: 'pointer',
        marginTop: '6px', transition: 'all 0.2s',
      }}
    >
      {copied ? '✅ Copiado!' : '📋 Copiar endereço'}
    </button>
  )
}

// ─── BLOCO DE ENDEREÇO ────────────────────────────────────────────────────────
function AddressBlock({ lat, lng, dark = false }) {
  const [address, setAddress] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!lat || !lng) return
    setLoading(true)
    enqueueGeocode(lat, lng, (addr) => {
      setAddress(addr)
      setLoading(false)
    })
  }, [lat, lng])

  const textColor = dark ? '#cbd5e1' : '#374151'
  const labelColor = dark ? '#64748b' : '#9ca3af'
  const loadingColor = dark ? '#475569' : '#9ca3af'

  if (loading) return (
    <div style={{ color: loadingColor, fontSize: '11px', fontStyle: 'italic', padding: '4px 0' }}>
      🔍 Buscando endereço...
    </div>
  )

  if (!address) return (
    <div style={{ color: loadingColor, fontSize: '11px', fontStyle: 'italic' }}>
      Endereço não encontrado
    </div>
  )

  return (
    <div style={{ fontSize: '11px', lineHeight: '1.9' }}>
      {address.street && (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px', flexWrap: 'wrap' }}>
          <span style={{ color: labelColor }}>Rua/Av:</span>
          <span style={{ color: textColor, fontWeight: '600' }}>{address.street}</span>
          {address.numberLabel === 'exato' && (
            <span style={{ background: '#052e16', color: '#4ade80', fontSize: '9px', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
              Nº exato
            </span>
          )}
          {address.numberLabel === 'aproximado' && (
            <span style={{ background: '#451a03', color: '#fb923c', fontSize: '9px', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
              ~aproximado
            </span>
          )}
        </div>
      )}
      {!address.houseNumber && !address.numberLabel && address.street && (
        <div style={{ color: dark ? '#f59e0b' : '#d97706', fontSize: '10px', fontStyle: 'italic' }}>
          ⚠️ Número não disponível para esta coordenada
        </div>
      )}
      {address.suburb && (
        <div>
          <span style={{ color: labelColor }}>Bairro: </span>
          <span style={{ color: textColor }}>{address.suburb}</span>
        </div>
      )}
      {address.city && (
        <div>
          <span style={{ color: labelColor }}>Cidade: </span>
          <span style={{ color: textColor }}>{address.city}{address.stateCode ? ` — ${address.stateCode}` : ''}</span>
        </div>
      )}
      {address.state && !address.stateCode && (
        <div>
          <span style={{ color: labelColor }}>Estado: </span>
          <span style={{ color: textColor }}>{address.state}</span>
        </div>
      )}
      {address.postcode && (
        <div>
          <span style={{ color: labelColor }}>CEP: </span>
          <span style={{ color: textColor, fontWeight: '700' }}>{address.postcode}</span>
        </div>
      )}
      {address.country && (
        <div>
          <span style={{ color: labelColor }}>País: </span>
          <span style={{ color: textColor }}>{address.country}</span>
        </div>
      )}
      <CopyButton text={address.full} />
    </div>
  )
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function FlyToUser({ target }) {
  const map = useMap()
  useEffect(() => {
    if (target?.lat && target?.lng) map.flyTo([target.lat, target.lng], 17, { duration: 1.2 })
  }, [target, map])
  return null
}

function formatTime(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('pt-BR')
}

function formatDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR')
}

// ─── LOGIN ────────────────────────────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!password.trim()) return
    setLoading(true); setError('')
    onLogin(password, (err) => { setLoading(false); setError(err) })
  }

  return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f172a' }}>
      <div style={{ background: '#1e293b', borderRadius: '16px', padding: '48px 40px', width: '360px', boxShadow: '0 25px 50px rgba(0,0,0,0.5)' }}>
        <div style={{ textAlign: 'center', marginBottom: '32px' }}>
          <div style={{ fontSize: '48px', marginBottom: '12px' }}>🗺️</div>
          <h1 style={{ fontSize: '22px', fontWeight: '700', color: '#f1f5f9' }}>GeoTracker Admin</h1>
          <p style={{ fontSize: '13px', color: '#64748b', marginTop: '4px' }}>Painel de rastreamento em tempo real</p>
        </div>
        <form onSubmit={handleSubmit}>
          <input type="password" placeholder="Senha de administrador" value={password}
            onChange={e => setPassword(e.target.value)} autoFocus
            style={{ width: '100%', padding: '12px 14px', borderRadius: '8px', border: `1px solid ${error ? '#7f1d1d' : '#334155'}`, background: '#0f172a', color: '#f1f5f9', fontSize: '14px', outline: 'none', marginBottom: '8px' }}
          />
          {error && <p style={{ color: '#f87171', fontSize: '13px', marginBottom: '8px' }}>{error}</p>}
          <button type="submit" disabled={loading}
            style={{ width: '100%', padding: '12px', borderRadius: '8px', border: 'none', background: loading ? '#334155' : '#3b82f6', color: '#fff', fontSize: '14px', fontWeight: '600', cursor: loading ? 'not-allowed' : 'pointer', marginTop: '4px' }}
          >
            {loading ? 'Conectando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  )
}

// ─── CARD DO USUÁRIO ──────────────────────────────────────────────────────────
function UserCard({ user, selected, onSelect, onRename }) {
  const [editing, setEditing] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [expanded, setExpanded] = useState(false)
  const inputRef = useRef(null)

  const startEdit = (e) => {
    e.stopPropagation()
    setNameInput(user.name || '')
    setEditing(true)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const submitRename = () => {
    if (nameInput.trim()) onRename(user.id, nameInput.trim())
    setEditing(false)
  }

  const hasLocation = user.lat !== null && user.lng !== null

  return (
    <div style={{
      background: selected ? '#1d4ed8' : '#1e293b',
      borderRadius: '10px', marginBottom: '8px',
      border: `1px solid ${selected ? '#3b82f6' : '#334155'}`,
      transition: 'all 0.15s', opacity: user.online ? 1 : 0.65,
      overflow: 'hidden',
    }}>
      {/* Header clicável */}
      <div
        onClick={() => { hasLocation && onSelect(user); setExpanded(e => !e) }}
        style={{ padding: '10px 12px', cursor: hasLocation ? 'pointer' : 'default' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
          <div style={{
            width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0,
            background: user.online ? '#4ade80' : '#64748b',
            boxShadow: user.online ? '0 0 6px #4ade80' : 'none',
          }} />
          {editing ? (
            <input ref={inputRef} value={nameInput} onChange={e => setNameInput(e.target.value)}
              onBlur={submitRename}
              onKeyDown={e => { if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') setEditing(false) }}
              onClick={e => e.stopPropagation()}
              placeholder="Nome do usuário"
              style={{ flex: 1, background: '#0f172a', border: '1px solid #3b82f6', borderRadius: '4px', padding: '2px 6px', color: '#f1f5f9', fontSize: '13px', outline: 'none' }}
            />
          ) : (
            <span style={{ flex: 1, fontSize: '13px', fontWeight: '600', color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {user.name || <span style={{ color: '#64748b', fontStyle: 'italic' }}>Sem nome</span>}
            </span>
          )}
          <button onClick={startEdit} title="Renomear"
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', padding: '2px 4px', color: '#94a3b8', flexShrink: 0 }}
          >✏️</button>
          <span style={{ color: '#475569', fontSize: '10px' }}>{expanded ? '▲' : '▼'}</span>
        </div>

        {/* Info resumida */}
        <div style={{ fontSize: '11px', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div>🌐 <span style={{ color: '#cbd5e1' }}>{user.ip}</span></div>
          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            📱 <span style={{ color: '#cbd5e1' }}>{user.device}</span>
          </div>
          <div>🕐 <span style={{ color: '#cbd5e1' }}>{formatTime(user.lastSeen)}</span></div>
        </div>
      </div>

      {/* Endereço expandido */}
      {expanded && hasLocation && (
        <div style={{
          padding: '10px 12px 12px',
          borderTop: `1px solid ${selected ? '#2563eb' : '#334155'}`,
          background: selected ? '#1e40af' : '#0f172a',
        }}>
          <div style={{ fontSize: '10px', color: '#64748b', fontWeight: '700', letterSpacing: '0.05em', marginBottom: '6px' }}>
            📍 ENDEREÇO COMPLETO
          </div>
          <AddressBlock lat={user.lat} lng={user.lng} dark />
          <div style={{ marginTop: '8px', fontSize: '10px', color: '#475569' }}>
            Coordenadas: {user.lat.toFixed(6)}, {user.lng.toFixed(6)}
            {user.accuracy && ` · Precisão: ~${Math.round(user.accuracy)}m`}
          </div>
        </div>
      )}

      {expanded && !hasLocation && (
        <div style={{ padding: '10px 12px', borderTop: '1px solid #334155', color: '#f59e0b', fontSize: '11px' }}>
          ⏳ Aguardando localização...
        </div>
      )}
    </div>
  )
}

// ─── APP PRINCIPAL ────────────────────────────────────────────────────────────
export default function App() {
  const [authed, setAuthed] = useState(false)
  const [users, setUsers] = useState([])
  const [selected, setSelected] = useState(null)
  const [search, setSearch] = useState('')
  const socketRef = useRef(null)

  const handleLogin = useCallback((password, onError) => {
    const socket = io(SERVER_URL, { query: { type: 'admin' }, auth: { password } })

    socket.on('auth:error', (msg) => { onError(msg); socket.disconnect() })

    socket.on('users:all', (allUsers) => {
      setUsers(allUsers); setAuthed(true); socketRef.current = socket
    })

    socket.on('user:connected', (user) => {
      setUsers(prev => prev.find(u => u.id === user.id) ? prev : [user, ...prev])
    })

    socket.on('user:updated', (user) => {
      setUsers(prev => prev.map(u => u.id === user.id ? user : u))
      setSelected(prev => prev?.id === user.id ? user : prev)
    })

    socket.on('users:cleared', () => {
      setUsers([])
      setSelected(null)
    })
  }, [])

  const handleRename = useCallback((id, name) => {
    socketRef.current?.emit('user:rename', { id, name })
  }, [])

  const [confirmClear, setConfirmClear] = useState(false)

  const handleClearAll = useCallback(() => {
    setConfirmClear(true)
  }, [])

  const confirmClearAll = useCallback(() => {
    socketRef.current?.emit('users:clear')
    setConfirmClear(false)
  }, [])

  if (!authed) return <LoginScreen onLogin={handleLogin} />

  const onlineCount = users.filter(u => u.online).length
  const withLocation = users.filter(u => u.lat !== null)

  const filtered = users
    .filter(u => {
      if (!search.trim()) return true
      const q = search.toLowerCase()
      return (u.name || '').toLowerCase().includes(q) || u.ip.includes(q) || u.device.toLowerCase().includes(q)
    })
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1
      return new Date(b.lastSeen) - new Date(a.lastSeen)
    })

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>

      {/* ── SIDEBAR ── */}
      <aside style={{ width: '340px', flexShrink: 0, background: '#0f172a', display: 'flex', flexDirection: 'column', borderRight: '1px solid #1e293b' }}>

        {/* Header */}
        <div style={{ padding: '16px', borderBottom: '1px solid #1e293b' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <h1 style={{ fontSize: '16px', fontWeight: '700', color: '#f1f5f9' }}>🗺️ GeoTracker</h1>
            <div style={{ display: 'flex', gap: '6px' }}>
              <span style={{ background: '#052e16', color: '#4ade80', padding: '3px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: '600' }}>
                {onlineCount} online
              </span>
              <span style={{ background: '#1e293b', color: '#94a3b8', padding: '3px 8px', borderRadius: '999px', fontSize: '11px', border: '1px solid #334155' }}>
                {users.length} total
              </span>
            </div>
          </div>
          <input type="text" placeholder="Buscar por nome, IP ou dispositivo..." value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #334155', background: '#1e293b', color: '#f1f5f9', fontSize: '12px', outline: 'none' }}
          />
        </div>

        {/* Lista */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px', scrollbarWidth: 'thin' }}>
          {filtered.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#475569', fontSize: '13px', marginTop: '48px' }}>
              <div style={{ fontSize: '32px', marginBottom: '8px' }}>📭</div>
              {search ? 'Nenhum resultado' : 'Aguardando conexões...'}
            </div>
          ) : (
            filtered.map(user => (
              <UserCard key={user.id} user={user} selected={selected?.id === user.id}
                onSelect={setSelected} onRename={handleRename} />
            ))
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 14px', borderTop: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {confirmClear ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <p style={{ fontSize: '12px', color: '#fca5a5', textAlign: 'center', margin: 0, fontWeight: '600' }}>
                Tem certeza? Isso remove todos.
              </p>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button onClick={() => setConfirmClear(false)}
                  style={{ flex: 1, padding: '9px', borderRadius: '8px', background: '#1e293b', border: '1px solid #334155', color: '#94a3b8', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}
                >
                  Cancelar
                </button>
                <button onClick={confirmClearAll}
                  style={{ flex: 1, padding: '9px', borderRadius: '8px', background: '#7f1d1d', border: '1px solid #ef4444', color: '#fca5a5', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
                >
                  🗑️ Confirmar
                </button>
              </div>
            </div>
          ) : (
            <button onClick={handleClearAll}
              style={{ width: '100%', padding: '10px', borderRadius: '8px', background: '#450a0a', border: '1px solid #7f1d1d', color: '#f87171', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
            >
              🗑️ Limpar todos os usuários
            </button>
          )}
          <p style={{ fontSize: '11px', color: '#475569', textAlign: 'center', margin: 0 }}>
            Clique no ▼ para ver endereço · ✏️ para renomear
          </p>
        </div>
      </aside>

      {/* ── MAPA ── */}
      <main style={{ flex: 1, position: 'relative' }}>
        <MapContainer center={[-14.235, -51.9253]} zoom={4} style={{ height: '100%', width: '100%' }}>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {withLocation.map(user => (
            <Marker key={user.id} position={[user.lat, user.lng]}
              icon={user.online ? onlineIcon : offlineIcon}
              eventHandlers={{ click: () => setSelected(user) }}
            >
              <Popup minWidth={240}>
                <div style={{ fontFamily: 'system-ui, sans-serif', padding: '4px 0' }}>
                  <div style={{ fontWeight: '700', fontSize: '14px', marginBottom: '8px', color: '#111' }}>
                    {user.online ? '🟢' : '⚫'} {user.name || '(Sem nome)'}
                  </div>
                  <div style={{ fontSize: '12px', color: '#555', marginBottom: '10px', lineHeight: '1.7' }}>
                    <div>🌐 {user.ip}</div>
                    <div>📱 {user.device}</div>
                    <div>🕐 {formatDate(user.lastSeen)}</div>
                    {user.accuracy && <div>🎯 Precisão: ~{Math.round(user.accuracy)}m</div>}
                  </div>
                  <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '8px' }}>
                    <div style={{ fontSize: '10px', color: '#9ca3af', fontWeight: '700', marginBottom: '4px' }}>
                      📍 ENDEREÇO
                    </div>
                    <AddressBlock lat={user.lat} lng={user.lng} dark={false} />
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}

          {selected?.lat && selected?.accuracy && (
            <Circle center={[selected.lat, selected.lng]} radius={selected.accuracy}
              pathOptions={{ color: '#3b82f6', fillColor: '#3b82f6', fillOpacity: 0.1, weight: 1 }}
            />
          )}

          <FlyToUser target={selected} />
        </MapContainer>

        {/* Painel do usuário selecionado */}
        {selected && (
          <div style={{
            position: 'absolute', top: '12px', right: '12px', zIndex: 1000,
            background: 'rgba(15,23,42,0.97)', borderRadius: '12px',
            padding: '16px', border: '1px solid #334155',
            fontSize: '12px', color: '#cbd5e1', width: '280px',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <span style={{ fontWeight: '700', fontSize: '13px', color: '#f1f5f9' }}>
                📌 {selected.name || 'Sem nome'}
              </span>
              <button onClick={() => setSelected(null)}
                style={{ background: '#334155', border: 'none', borderRadius: '6px', padding: '3px 8px', color: '#94a3b8', fontSize: '11px', cursor: 'pointer' }}
              >✕</button>
            </div>

            <div style={{ fontSize: '11px', lineHeight: '1.7', marginBottom: '10px' }}>
              <div>🌐 {selected.ip}</div>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📱 {selected.device}</div>
              <div>🕐 {formatDate(selected.lastSeen)}</div>
              {selected.accuracy && <div>🎯 ~{Math.round(selected.accuracy)}m de precisão</div>}
            </div>

            {selected.lat && (
              <>
                <div style={{ borderTop: '1px solid #1e293b', paddingTop: '10px' }}>
                  <div style={{ fontSize: '10px', color: '#64748b', fontWeight: '700', letterSpacing: '0.05em', marginBottom: '6px' }}>
                    📍 ENDEREÇO COMPLETO
                  </div>
                  <AddressBlock lat={selected.lat} lng={selected.lng} dark />
                </div>
                <div style={{ marginTop: '8px', fontSize: '10px', color: '#475569' }}>
                  {selected.lat.toFixed(6)}, {selected.lng.toFixed(6)}
                </div>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
