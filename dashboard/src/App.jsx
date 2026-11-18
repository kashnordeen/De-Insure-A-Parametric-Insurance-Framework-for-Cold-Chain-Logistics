import { useState, useEffect, useMemo, useRef } from 'react'
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet'
import L from 'leaflet'
import { emptyTelemetryHistory, ingestTelemetry, downloadCsv, telemetrySourceLabel } from './telemetry.js'
import { fetchApi, startPolling } from './polling.js'
import { readWallet } from './wallet.js'
import { contractSnapshot } from './contract.js'
import ContractFlow from './ContractFlow.jsx'

// Map View Recenter Controller
function MapRecenter({ center }) {
  const map = useMap()
  const [lat, lng] = center || []
  useEffect(() => {
    try {
      if (map && Number.isFinite(lat) && Number.isFinite(lng)) {
        map.flyTo([lat, lng], map.getZoom(), { duration: 1.2 })
      }
    } catch (e) {
      // Map flyTo safe guard
    }
  }, [lat, lng, map])
  return null
}

// Sparkline SVG Generator
const generateSparkline = (data, width = 100, height = 30) => {
  if (!data || data.length < 2) return 'M 0 15 L 100 15'
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  return data.map((val, i) => {
    const x = (i / (data.length - 1)) * width
    const y = height - ((val - min) / range) * (height - 8) - 4
    return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
}

// Safe Number Formatting Helper to prevent TypeError on null/undefined
const safeFixed = (val, decimals = 1, fallback = '--') => {
  if (val === null || val === undefined || isNaN(Number(val))) return fallback
  return Number(val).toFixed(decimals)
}

function App() {
  const [theme, setTheme] = useState('light')

  // Local view selection; this prototype has no user authentication.
  const [userRole, setUserRole] = useState(() => {
    return localStorage.getItem('deinsure_user_role') || null // 'client' | 'admin' | null
  })

  const [activeTab, setActiveTab] = useState(() => {
    const role = localStorage.getItem('deinsure_user_role')
    return role === 'client' ? 'Package Tracker & Insurance' : 'Dashboard'
  })

  // Keep the selected demo view on its own tabs.
  useEffect(() => {
    if (userRole === 'client') {
      const clientAllowedTabs = ['Package Tracker & Insurance', 'Alerts', 'Crypto Wallet', 'Settings']
      if (!clientAllowedTabs.includes(activeTab)) {
        setActiveTab('Package Tracker & Insurance')
      }
    }
  }, [userRole, activeTab])

  const [selectedRoleChoice, setSelectedRoleChoice] = useState('client') // 'client' | 'admin'
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')

  const handleLoginSubmit = (e) => {
    if (e) e.preventDefault()
    const roleToSet = selectedRoleChoice
    setUserRole(roleToSet)
    localStorage.setItem('deinsure_user_role', roleToSet)

    if (roleToSet === 'client') {
      setActiveTab('Package Tracker & Insurance')
    } else {
      setActiveTab('Dashboard')
    }

    setAlerts(prev => [{
      id: Date.now(),
      title: `Viewing ${roleToSet.toUpperCase()} demo`,
      detail: roleToSet === 'client'
        ? 'Welcome to Client Portal! Manage vaccine policy & live package tracking.'
        : 'Welcome Admin! Full command center access active.',
      time: new Date().toLocaleTimeString(),
      level: 'Info',
      read: false
    }, ...prev])
  }

  const handleQuickDemoLogin = (role) => {
    setSelectedRoleChoice(role)
    setUserRole(role)
    localStorage.setItem('deinsure_user_role', role)

    if (role === 'client') {
      setActiveTab('Package Tracker & Insurance')
      setLoginEmail('client@hospital.org')
    } else {
      setActiveTab('Dashboard')
      setLoginEmail('admin@deinsure.io')
    }

    setAlerts(prev => [{
      id: Date.now(),
      title: `Demo Session Activated (${role.toUpperCase()})`,
      detail: `Viewing ${role === 'client' ? 'Client' : 'Admin'} demo; no account authentication is configured.`,
      time: new Date().toLocaleTimeString(),
      level: 'Info',
      read: false
    }, ...prev])
  }

  const handleLogout = () => {
    setUserRole(null)
    localStorage.removeItem('deinsure_user_role')
    setLoginEmail('')
    setLoginPassword('')
  }

  const [telemetry, setTelemetry] = useState({ temp: null, hum: null, battery: null })
  const [telemetrySource, setTelemetrySource] = useState(null)
  const [shelfLife, setShelfLife] = useState(null)
  const [contractState, setContractState] = useState('Unknown')
  const [coverageEth, setCoverageEth] = useState(null)
  const [location, setLocation] = useState({ lat: null, lng: null })
  const [locationHistory, setLocationHistory] = useState([])
  const [blockchainInfo, setBlockchainInfo] = useState(() => contractSnapshot(null))
  const [walletAddress, setWalletAddress] = useState(null)
  const [walletConnected, setWalletConnected] = useState(false)
  const [walletBalance, setWalletBalance] = useState('0.00')
  const [networkName, setNetworkName] = useState('Not connected')
  const [showWalletModal, setShowWalletModal] = useState(false)
  const [walletConnecting, setWalletConnecting] = useState(false)
  const walletRequestRef = useRef(0)
  const [telemetryLogs, setTelemetryLogs] = useState([])
  const [showTelemetryHistory, setShowTelemetryHistory] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')

  const [alerts, setAlerts] = useState([
    { id: 1, title: 'Waiting for telemetry', detail: 'Connect the signed ESP32 device to begin live monitoring.', time: new Date().toLocaleTimeString(), level: 'Info', read: false }
  ])
  const [activeToast, setActiveToast] = useState(null)
  const lastToastRef = useRef(0)
  const telemetryHistoryRef = useRef(emptyTelemetryHistory())
  const [isPacketPulsing, setIsPacketPulsing] = useState(false)
  const [showAlertDropdown, setShowAlertDropdown] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const mutedRef = useRef(isMuted)
  useEffect(() => { mutedRef.current = isMuted }, [isMuted])
  const [deviceOnline, setDeviceOnline] = useState(false)
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  const [teamMembers, setTeamMembers] = useState([
    { id: 1, name: 'Lead System Architect', role: 'Smart Contract & Full-Stack Lead', email: 'lead@deinsure.io' },
    { id: 2, name: 'Embedded IoT Engineer', role: 'ESP32 Firmware & AWS Integration', email: 'hardware@deinsure.io' },
    { id: 3, name: 'AI / ML Specialist', role: 'PyTorch Spoilage & Risk Modeling', email: 'ml@deinsure.io' }
  ])
  const [editingTeam, setEditingTeam] = useState(false)
  const [alertFilter, setAlertFilter] = useState('All')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // Initial App Splash Screen Loading State
  const [appLoading, setAppLoading] = useState(true)
  const [loadingPercent, setLoadingPercent] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => {
      setLoadingPercent(prev => {
        if (prev >= 100) {
          clearInterval(timer)
          setTimeout(() => setAppLoading(false), 250)
          return 100
        }
        return prev + 12
      })
    }, 80)
    return () => clearInterval(timer)
  }, [])

  // Safe Memoized Leaflet Custom Marker Icon
  const cargoIcon = useMemo(() => {
    return L.divIcon({
      className: 'custom-leaflet-marker',
      html: `
        <div style="
          background-color: #2563eb;
          width: 40px;
          height: 40px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          box-shadow: 0 0 0 8px rgba(37, 99, 235, 0.25);
          border: 3px solid #ffffff;
        ">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="1" y="3" width="15" height="13"/>
            <polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/>
            <circle cx="5.5" cy="18.5" r="2.5"/>
            <circle cx="18.5" cy="18.5" r="2.5"/>
          </svg>
        </div>
      `,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      popupAnchor: [0, -22]
    })
  }, [])

  // Rolling History Buffers for Live Dynamic Sparklines
  const [tempHistory, setTempHistory] = useState([])
  const [humHistory, setHumHistory] = useState([])
  const [batteryHistory, setBatteryHistory] = useState([])

  // Toggle Light / Dark Theme
  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light'
    setTheme(nextTheme)
    document.documentElement.setAttribute('data-theme', nextTheme)
  }

  const applyWallet = snapshot => {
    setWalletAddress(snapshot?.address || null)
    setWalletConnected(Boolean(snapshot))
    setWalletBalance(snapshot?.balance || '0.00')
    setNetworkName(snapshot?.network || 'Not connected')
  }

  // Refresh account, balance, and network together; ignore superseded requests.
  useEffect(() => {
    let active = true
    const refresh = async () => {
      const request = ++walletRequestRef.current
      try {
        const snapshot = await readWallet(window.ethereum)
        if (active && request === walletRequestRef.current) applyWallet(snapshot)
      } catch {
        if (active && request === walletRequestRef.current) applyWallet(null)
      }
    }
    const ethereum = window.ethereum
    if (ethereum) void refresh()
    ethereum?.on?.('accountsChanged', refresh)
    ethereum?.on?.('chainChanged', refresh)
    return () => {
      active = false
      ethereum?.removeListener?.('accountsChanged', refresh)
      ethereum?.removeListener?.('chainChanged', refresh)
    }
  }, [])

  const handleConnectWallet = async () => {
    const request = ++walletRequestRef.current
    setWalletConnecting(true)
    try {
      const snapshot = await readWallet(window.ethereum, true)
      if (request !== walletRequestRef.current) return
      if (!snapshot) throw new Error('No wallet account selected')
      applyWallet(snapshot)
      setActiveToast({
        id: Date.now(), type: 'success',
        message: `Crypto Wallet Connected: ${snapshot.address.substring(0, 6)}...${snapshot.address.slice(-4)}`
      })
    } catch (error) {
      if (request !== walletRequestRef.current) return
      applyWallet(null)
      setActiveToast({ id: Date.now(), type: 'error', message: error.message || 'Failed to connect wallet' })
    } finally {
      setWalletConnecting(false)
      setShowWalletModal(false)
    }
  }

  const handleDisconnectWallet = () => {
    walletRequestRef.current++
    applyWallet(null)
    setActiveToast({ id: Date.now(), type: 'info', message: 'Crypto Wallet Disconnected' })
  }

  // Auto-vanish Toast popup after 2 seconds
  useEffect(() => {
    if (activeToast) {
      const timer = setTimeout(() => {
        setActiveToast(null)
      }, 2000)
      return () => clearTimeout(timer)
    }
  }, [activeToast])

  // Process one fresh packet once, even when the API is polled more frequently.
  useEffect(() => {
    let pulseTimer
    const stop = startPolling(async signal => {
      try {
        const data = await fetchApi('/telemetry', signal)
        if (signal.aborted) return
        const next = ingestTelemetry(telemetryHistoryRef.current, data)
        telemetryHistoryRef.current = next
        const reading = next.reading
        setDeviceOnline(reading.online)
        setTelemetrySource(reading.source)
        setTelemetry({ temp: reading.temp, hum: reading.hum, battery: reading.battery })
        setLocation({ lat: reading.lat, lng: reading.lng })
        if (!reading.online) setShelfLife(null)
        if (!next.newPacket) return
        setTempHistory(next.temperatures)
        setHumHistory(next.humidities)
        setBatteryHistory(next.batteries)
        setLocationHistory(next.route)
        setTelemetryLogs(next.logs)
        setIsPacketPulsing(true)
        clearTimeout(pulseTimer)
        pulseTimer = setTimeout(() => setIsPacketPulsing(false), 1200)

        const now = Date.now()
        if (reading.temp !== null && reading.temp > 15 && now - lastToastRef.current > 10000) {
          lastToastRef.current = now
          if (!mutedRef.current) setActiveToast({
            id: now, title: 'Thermal Spike Alert', level: 'critical',
            body: `ESP32 sensor recorded ${safeFixed(reading.temp, 1)}°C (exceeds 15.0°C threshold)`
          })
          setAlerts(previous => [{
            id: now, title: 'Thermal Spike Detected', level: 'Critical', read: false,
            detail: `Sensor reported ${safeFixed(reading.temp, 1)}°C (>15.0°C threshold). Spoilage model active.`,
            time: new Date(now).toLocaleTimeString()
          }, ...previous.slice(0, 99)])
        }
      } catch {
        if (signal.aborted) return
        setDeviceOnline(false)
        setTelemetry({ temp: null, hum: null, battery: null })
        setLocation({ lat: null, lng: null })
        setShelfLife(null)
      }
    }, 1000)
    return () => {
      stop()
      clearTimeout(pulseTimer)
    }
  }, [])

  const downloadCSV = () => downloadCsv(telemetryLogs)

  // Independent requests keep contract status available when inference is unavailable.
  useEffect(() => startPolling(async signal => {
    const [decisionResult, contractResult] = await Promise.allSettled([
      fetchApi('/decision', signal), fetchApi('/contract', signal)
    ])
    if (signal.aborted) return
    const probability = decisionResult.status === 'fulfilled' ? decisionResult.value?.risk_probability : null
    setShelfLife(deviceOnline && Number.isFinite(probability) && probability >= 0 && probability <= 1 ? probability : null)
    const contract = contractSnapshot(contractResult.status === 'fulfilled' ? contractResult.value : null)
    setContractState(contract.state)
    setCoverageEth(contract.coverageEth)
    setBlockchainInfo(contract)
    if (!walletConnected) setNetworkName(contract.connected ? 'Hardhat Localhost' : 'Not connected')
  }, 5000), [deviceOnline, walletConnected])

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text)
  }

  const circumference = 440
  const strokeDashoffset = circumference - ((shelfLife ?? 0) * circumference)
  const currentPos = [location.lat, location.lng]
  const hasLocation = location.lat !== null && location.lng !== null
  const premiumLabel = blockchainInfo.premiumEth === null ? 'Unavailable' : `${blockchainInfo.premiumEth} ETH (local)`
  const temperatureLabel = !deviceOnline || telemetry.temp === null ? 'No reading'
    : telemetry.temp > 15 ? 'Above claim threshold'
    : telemetry.temp >= 2 && telemetry.temp <= 8 ? 'Within 2–8°C target' : 'Outside 2–8°C target'

  const filteredLogs = telemetryLogs.filter(log =>
    log.time.toLowerCase().includes(searchTerm.toLowerCase()) ||
    log.status.toLowerCase().includes(searchTerm.toLowerCase()) ||
    log.sig.toLowerCase().includes(searchTerm.toLowerCase())
  )

  const unreadAlertsCount = alerts.filter(a => !a.read).length

  const navTabs = useMemo(() => {
    if (userRole === 'client') {
      return [
        { name: 'Package Tracker & Insurance', icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4' },
        { name: 'Alerts', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9', badge: unreadAlertsCount },
        { name: 'Crypto Wallet', icon: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z' },
        { name: 'Settings', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z' }
      ]
    }
    return [
      { name: 'Dashboard', icon: 'M4 5a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM14 5a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zM4 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zM14 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z' },
      { name: 'Telemetry', icon: 'M13 10V3L4 14h7v7l9-11h-7z' },
      { name: 'AI Insights', icon: 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z' },
      { name: 'Contracts', icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
      { name: 'Alerts', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9', badge: unreadAlertsCount },
      { name: 'Crypto Wallet', icon: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z' },
      { name: 'Settings', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z' }
    ]
  }, [userRole, unreadAlertsCount])

  return (
    <div className="app-container">
      {/* PUBLIC LANDING PAGE (Unauthenticated / Role Selection) */}
      {!userRole && (
        <div className="landing-page-container">
          <div className="landing-backdrop-glow"></div>

          {/* Landing Header Navbar */}
          <header className="landing-navbar">
            <div className="landing-brand">
              <div className="brand-icon" style={{ width: 42, height: 42, borderRadius: 12 }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
              </div>
              <div>
                <div className="landing-brand-title">De-Insure</div>
                <div className="landing-brand-subtitle">Autonomous Parametric Protection</div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
              <div className="theme-toggle-btn" onClick={toggleTheme} title="Toggle Theme">
                <div className="theme-toggle-thumb">
                  {theme === 'light' ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
                    </svg>
                  )}
                </div>
              </div>
            </div>
          </header>

          {/* Hero Content Area */}
          <main className="landing-hero-content">
            <div className="landing-hero-header">
              <div className="landing-badge">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
                Autonomous Cold-Chain Insurance Framework
              </div>

              <h1 className="landing-hero-title">
                Hardware-to-Blockchain Parametric Cargo Protection
              </h1>

              <p className="landing-hero-subtitle">
                De-Insure protects high-value temperature-sensitive shipments (vaccines, pharmaceuticals, perishables).
                Combining ESP32 hardware ECDSA signatures, PyTorch AI spoilage predictions, and hierarchical oracle approval for local contract settlement.
              </p>
            </div>

            {/* 2 PROMINENT HERO ROLE SELECTION CARDS */}
            <div className="landing-role-cards-grid">
              {/* CLIENT CARD */}
              <div className="landing-role-card client-card">
                <div>
                  <div className="landing-card-header">
                    <div className="landing-card-icon">
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/>
                      </svg>
                    </div>
                    <div>
                      <span className="landing-card-tag">Cargo Owner Portal</span>
                      <h2 className="landing-card-title">Client / Buyer View</h2>
                    </div>
                  </div>

                  <p className="landing-card-desc">
                    Ideal for hospitals, pharmacies, and vaccine distributors ordering temperature-critical cargo.
                  </p>

                  <ul className="landing-card-checklist">
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Track live GPS package location &amp; container temperature</span>
                    </li>
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Inspect the local escrow policy and connect a wallet for testing</span>
                    </li>
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Claims can settle after validated telemetry and both risk checks approve</span>
                    </li>
                  </ul>
                </div>

                <button className="client-card-btn" onClick={() => handleQuickDemoLogin('client')}>
                  <span>📦 Enter Client Portal →</span>
                </button>
              </div>

              {/* ADMIN CARD */}
              <div className="landing-role-card admin-card">
                <div>
                  <div className="landing-card-header">
                    <div className="landing-card-icon">
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                      </svg>
                    </div>
                    <div>
                      <span className="landing-card-tag">System Command Center</span>
                      <h2 className="landing-card-title">Admin / Insurer View</h2>
                    </div>
                  </div>

                  <p className="landing-card-desc">
                    Ideal for insurance operators, risk managers, and system auditors overseeing cold-chain infrastructure.
                  </p>

                  <ul className="landing-card-checklist">
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Fund coverage in a deployed smart contract</span>
                    </li>
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Monitor 3-Oracle worker consensus &amp; PyTorch ML risk scores</span>
                    </li>
                    <li>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      <span>Inspect raw ESP32 MQTT hardware telemetry &amp; ECDSA signatures</span>
                    </li>
                  </ul>
                </div>

                <button className="admin-card-btn" onClick={() => handleQuickDemoLogin('admin')}>
                  <span>🛡️ Enter Admin Command Center →</span>
                </button>
              </div>
            </div>

            {/* FEATURE SHOWCASE GRID */}
            <div className="landing-features-header">
              <h3 className="landing-features-title">Enterprise Security Architecture</h3>
            </div>

            <div className="landing-features-grid">
              <div className="landing-feature-item">
                <div className="landing-feature-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16"/></svg>
                </div>
                <div className="landing-feature-title">ESP32 Hardware Signing</div>
                <div className="landing-feature-desc">DHT22 sensor telemetry signed on-chip with secp256k1 ECDSA private key. Zero dummy fallbacks.</div>
              </div>

              <div className="landing-feature-item">
                <div className="landing-feature-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg>
                </div>
                <div className="landing-feature-title">PyTorch ML Spoilage Model</div>
                <div className="landing-feature-desc">Neural model trained and evaluated on generated cold-chain scenarios.</div>
              </div>

              <div className="landing-feature-item">
                <div className="landing-feature-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                </div>
                <div className="landing-feature-title">Security Gate + Two Risk Checks</div>
                <div className="landing-feature-desc">Decentralized voting across Node A (Crypto), Node B (PyTorch ML), and Node C (Thermal Excursion Policy).</div>
              </div>

              <div className="landing-feature-item">
                <div className="landing-feature-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                </div>
                <div className="landing-feature-title">Hardened EVM Escrow</div>
                <div className="landing-feature-desc">Solidity 0.8.20 smart contract built with OpenZeppelin ReentrancyGuard for non-custodial capital security.</div>
              </div>
            </div>
          </main>
        </div>
      )}

      {/* Initial App Loading & Splash Screen */}
      {appLoading && (
        <div className="app-splash-screen">
          <div className="splash-content">
            <div className="splash-logo-container">
              <div className="splash-logo-glow"></div>
              <div className="brand-icon splash-icon">
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
              </div>
            </div>

            <h1 className="splash-title">De-Insure</h1>
            <p className="splash-subtitle">Smart Parametric Cargo Protection</p>

            <div className="splash-progress-track">
              <div className="splash-progress-fill" style={{ width: `${loadingPercent}%` }}></div>
            </div>

            <div className="splash-status-text">
              {loadingPercent < 40 ? 'Connecting to ESP32 Telemetry...' : loadingPercent < 80 ? 'Synchronizing EVM Node...' : 'Ready!'}
            </div>
          </div>
        </div>
      )}

      {/* Floating Live Toast Notification Overlay */}
      {activeToast && (
        <div className="toast-container">
          <div className={`toast-card ${activeToast.level}`}>
            <div className="toast-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
            </div>
            <div>
              <div className="toast-title">{activeToast.title}</div>
              <div className="toast-body">{activeToast.body}</div>
            </div>
            <button className="toast-close" onClick={() => setActiveToast(null)}>✕</button>
          </div>
        </div>
      )}

      {/* Sidebar Navigation (Mobile Drawer Support) */}
      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div>
          <div className="brand-header">
            <div className="brand-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                <path d="M9 12l2 2 4-4"/>
              </svg>
            </div>
            <div>
              <div className="brand-title">De-Insure</div>
              <div className="brand-subtitle">{userRole === 'client' ? 'Client Package Portal' : 'Insurance Command Center'}</div>
            </div>
          </div>

          <nav>
            <ul className="nav-list">
              {navTabs.map(tab => (
                <li key={tab.name}>
                  <a
                    className={`nav-item ${activeTab === tab.name ? 'active' : ''}`}
                    onClick={() => {
                      setActiveTab(tab.name)
                      setMobileMenuOpen(false)
                      if (tab.name === 'Alerts') {
                        setAlerts(prev => prev.map(a => ({ ...a, read: true })))
                      }
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d={tab.icon}/>
                    </svg>
                    <span>{tab.name === 'Crypto Wallet' && walletConnected ? `Wallet (${walletAddress ? `${walletAddress.substring(0, 6)}...` : 'Connected'})` : tab.name}</span>
                    {tab.name === 'Crypto Wallet' && walletConnected ? (
                      <span className="telemetry-live-dot" style={{ background: '#10b981' }} title="Wallet Connected"></span>
                    ) : tab.name === 'Telemetry' ? (
                      <span className="telemetry-live-dot" title="Live Hardware Data Stream"></span>
                    ) : (
                      tab.badge !== undefined && tab.badge > 0 && <span className="nav-badge">{tab.badge}</span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        {/* Protection Footer Card & Logout */}
        <div className="sidebar-footer-card">
          <div className="sidebar-footer-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
          </div>
          <h4>{userRole === 'client' ? 'Vaccine Cargo Protected' : 'System Command Active'}</h4>
          <p>{userRole === 'client' ? 'Check local policy and claim status' : 'Live signed telemetry and local oracle decisions'}</p>
          <button className="btn-sidebar-footer" onClick={() => setShowDetailsModal(true)}>
            View Details
          </button>
        </div>
      </aside>

      {/* Main Area */}
      <main className="main-wrapper">
        {/* Header Navbar */}
        <header className="top-nav">
          {/* Mobile Hamburger Toggle & Brand Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button
              className="mobile-hamburger-btn"
              onClick={() => setMobileMenuOpen(prev => !prev)}
              title="Toggle Navigation Menu"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="3" y1="6" x2="21" y2="6"/>
                <line x1="3" y1="12" x2="21" y2="12"/>
                <line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>

            <div className="mobile-brand-header" onClick={() => setActiveTab('Dashboard')}>
              <div className="brand-icon" style={{ width: 34, height: 34, borderRadius: 10 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
              </div>
              <div className="mobile-brand-text">
                <div className="mobile-brand-title">De-Insure</div>
                <div className="mobile-brand-subtitle">Smart Protection</div>
              </div>
            </div>
          </div>

          <div className="top-actions">
            {/* Mobile View Details Button */}
            <button
              className="btn-view-details-mobile"
              onClick={() => setShowDetailsModal(true)}
              title="View System Architecture & Specifications"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
              <span>View Details</span>
            </button>

            {/* Theme Switcher */}
            <div className="theme-toggle-btn" onClick={toggleTheme} title="Toggle Theme">
              <div className="theme-toggle-thumb">
                {theme === 'light' ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
                  </svg>
                )}
              </div>
            </div>

            {/* Notifications Bell & Mini Alert Window Dropdown */}
            <div style={{ position: 'relative' }}>
              <button
                className="icon-btn"
                title="Notifications"
                onClick={() => setShowAlertDropdown(prev => !prev)}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/>
                </svg>
                {unreadAlertsCount > 0 && <span className="badge-dot">{unreadAlertsCount}</span>}
              </button>

              {/* MINI ALERT WINDOW DROPDOWN */}
              {showAlertDropdown && (
                <div className="mini-alert-dropdown">
                  <div className="mini-alert-header">
                    <span>System Alerts ({unreadAlertsCount} new)</span>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <button
                        className="mini-alert-link"
                        onClick={() => setIsMuted(prev => !prev)}
                        style={{ color: isMuted ? '#ef4444' : 'var(--primary-blue)' }}
                      >
                        {isMuted ? 'Muted' : 'Mute'}
                      </button>
                      <button className="mini-alert-link" onClick={() => setAlerts(prev => prev.map(a => ({ ...a, read: true })))}>Mark Read</button>
                    </div>
                  </div>
                  <div className="mini-alert-list">
                    {alerts.length === 0 ? (
                      <div style={{ padding: '1.25rem', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        No active notifications
                      </div>
                    ) : (
                      alerts.slice(0, 5).map(alert => (
                        <div key={alert.id} className={`mini-alert-item ${!alert.read ? 'unread' : ''}`}>
                          <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-main)' }}>{alert.title}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>{alert.detail}</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>{alert.time}</div>
                        </div>
                      ))
                    )}
                  </div>
                  <div
                    className="mini-alert-footer"
                    onClick={() => {
                      setActiveTab('Alerts')
                      setShowAlertDropdown(false)
                    }}
                  >
                    View All Alerts Center →
                  </div>
                </div>
              )}
            </div>

            {/* Dribbble-Style User Profile Pill & Quick Switch */}
            {userRole && (
              <div
                className="header-user-profile-pill"
                onClick={handleLogout}
                title="Click to Switch Role or Logout"
              >
                <div className="user-avatar-circle">
                  {userRole === 'client' ? '📦' : '🛡️'}
                </div>
                <div className="user-profile-info">
                  <div className="user-profile-role">{userRole === 'client' ? 'Client Portal' : 'Admin Command'}</div>
                  <div className="user-profile-sub">Switch Role / Exit</div>
                </div>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ color: 'var(--text-muted)' }}>
                  <path d="M9 18l6-6-6-6"/>
                </svg>
              </div>
            )}

            {/* Live Network Pill */}
            <div className="network-pill">
              <span className="status-dot" style={{ width: 8, height: 8 }}></span>
              <span>Local prototype</span>
            </div>
          </div>
        </header>



        {/* CONDITIONALLY RENDER TAB VIEWS VS MAIN DASHBOARD */}
        {activeTab === 'Crypto Wallet' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>💳 EVM Crypto Wallet & Policy Escrow</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Optional wallet connection for local testing. This screen does not collect premiums or assign a payout address.</p>
              </div>
              <span className={`badge-tag ${walletConnected ? 'optimal' : 'danger'}`}>
                {walletConnected ? `Connected: ${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}` : 'Disconnected'}
              </span>
            </div>

            <div className="grid-2col" style={{ marginBottom: '1.5rem' }}>
              {/* Wallet Status & Provider Selection */}
              <div className="dashboard-panel">
                <h3 className="panel-title">Web3 Wallet Connection</h3>

                {walletConnected ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                    <div style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: 14, border: '1px solid var(--border-color)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Active Web3 Signer Address</span>
                        <span className="badge-pill green" style={{ fontSize: '0.72rem' }}>Connected</span>
                      </div>
                      <div style={{ fontFamily: 'monospace', fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary-blue)', wordBreak: 'break-all' }}>
                        {walletAddress}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                      <div style={{ background: 'var(--bg-surface)', padding: '1rem', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Connected Network</div>
                        <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.25rem' }}>{networkName}</div>
                      </div>
                      <div style={{ background: 'var(--bg-surface)', padding: '1rem', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Wallet ETH Balance</div>
                        <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--accent-green)', marginTop: '0.25rem' }}>{walletBalance} ETH</div>
                      </div>
                    </div>

                    <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#10b981', marginBottom: '0.15rem' }}>Wallet connected</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>The local policy uses its configured beneficiary; connecting this wallet does not change it.</div>
                    </div>

                    <button
                      onClick={handleDisconnectWallet}
                      style={{ padding: '0.85rem', borderRadius: 12, background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.3)', fontWeight: 700, cursor: 'pointer' }}
                    >
                      Disconnect Web3 Wallet
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                    <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>Connect a Web3 provider to inspect a local test account:</p>

                    <button
                      className="client-pay-premium-btn"
                      onClick={() => handleConnectWallet('metamask')}
                      disabled={walletConnecting}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                      <span>{walletConnecting ? 'Connecting Browser Extension...' : 'Connect MetaMask Browser Extension'}</span>
                    </button>



                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textAlign: 'center', marginTop: '0.35rem' }}>
                      This prototype uses the local Hardhat chain (8545) for contract testing.
                    </div>
                  </div>
                )}
              </div>

              {/* Escrow Parameters Summary */}
              <div className="dashboard-panel">
                <h3 className="panel-title">Contract Escrow Vault Parameters</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                  <div style={{ padding: '1rem', background: 'var(--bg-surface)', borderRadius: 12 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Smart Contract Address</div>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.88rem', fontWeight: 800, color: 'var(--primary-blue)', marginTop: '0.2rem' }}>{blockchainInfo.address}</div>
                  </div>
                  <div style={{ padding: '1rem', background: 'var(--bg-surface)', borderRadius: 12 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Coverage Vault Capital</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: 'var(--accent-green)', marginTop: '0.2rem' }}>{coverageEth === null ? 'Unavailable' : `${coverageEth} ETH (local)`}</div>
                  </div>
                  <div style={{ padding: '1rem', background: 'var(--bg-surface)', borderRadius: 12 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Policy Premium Fee</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--primary-blue)', marginTop: '0.2rem' }}>{premiumLabel}</div>
                  </div>
                  <div style={{ padding: '1rem', background: 'var(--bg-surface)', borderRadius: 12 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Security Standard</div>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, marginTop: '0.2rem' }}>Off-chain ECDSA validation • local oracle votes</div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : activeTab === 'Package Tracker & Insurance' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>📦 Vaccine Package Tracking & Parametric Insurance</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Live local device monitoring and Hardhat contract status; no real shipment is linked.</p>
              </div>
              <span className={`badge-tag ${telemetry.temp > 15 ? 'critical' : 'optimal'}`}>
                {temperatureLabel}
              </span>
            </div>

            {/* Client Vaccine Order & Insurance Premium Payment Card */}
            <div className="client-checkout-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                    <span className="badge-tag optimal" style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Local device test</span>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>• No shipment linked</span>
                  </div>
                  <h3 style={{ fontSize: '1.5rem', fontWeight: 900, margin: '0.2rem 0', color: 'var(--text-main)', letterSpacing: '-0.02em' }}>ESP32 Cold-Chain Prototype</h3>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    Device: <strong style={{ fontFamily: 'monospace', color: 'var(--primary-blue)' }}>ESP32_DeInsure_001</strong> • Policy: <strong>Local Hardhat test</strong>
                  </div>
                </div>

                <div style={{ textAlign: 'right', background: 'var(--bg-surface)', padding: '0.85rem 1.25rem', borderRadius: 16, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Coverage Vault Capital</div>
                  <div style={{ fontSize: '1.45rem', fontWeight: 900, color: 'var(--accent-green)', letterSpacing: '-0.02em' }}>{coverageEth === null ? 'Unavailable' : `${coverageEth} ETH (local)`}</div>
                </div>
              </div>

              {/* 4 Feature Chips */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '1rem', margin: '1.5rem 0' }}>
                <div style={{ padding: '0.9rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 14, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Required Temp Range</div>
                  <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.25rem' }}>2.0°C to 8.0°C</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--accent-green)', fontWeight: 600, marginTop: '0.15rem' }}>✓ Cold-Chain Protocol</div>
                </div>

                <div style={{ padding: '0.9rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 14, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Policy Premium</div>
                  <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--primary-blue)', marginTop: '0.25rem' }}>{premiumLabel}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 600, marginTop: '0.15rem' }}>Local demo only</div>
                </div>

                <div style={{ padding: '0.9rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 14, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Escrow Policy Status</div>
                  <div style={{ fontSize: '1rem', fontWeight: 800, color: contractState === 'Settled' ? '#ef4444' : '#10b981', marginTop: '0.25rem' }}>
                    {contractState === 'Settled' ? 'Claim Settled' : contractState === 'Completed' ? 'Journey completed safely' : 'Settlement Not Verified'}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 600, marginTop: '0.15rem' }}>
                    {contractState === 'Settled' ? 'Payout transaction submitted' : 'Check the local contract state'}
                  </div>
                </div>

                <div style={{ padding: '0.9rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 14, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Consensus Mechanism</div>
                  <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.25rem' }}>Security Gate + Two Risk Checks</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--primary-blue)', fontWeight: 600, marginTop: '0.15rem' }}>Local contract verification</div>
                </div>
              </div>

              {/* Pay Premium / Wallet Interaction Action */}
              <button
                className="client-pay-premium-btn"
                onClick={() => setShowWalletModal(true)}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
                </svg>
                <span>{walletConnected ? `Wallet connected (${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)})` : 'Connect Web3 Wallet for local testing'}</span>
              </button>
            </div>

            {/* Live Package Map & Telemetry Dashboard for Client */}
            <div className="grid-2col" style={{ marginBottom: '1.5rem' }}>
              {/* Map Component */}
              <div className="dashboard-panel map-panel" style={{ padding: '1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                  <div>
                    <h3 className="panel-title" style={{ margin: 0 }}>Live GPS Cargo Location</h3>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{location.lat !== null ? 'Live satellite fix' : 'No GPS fix reported'}</div>
                  </div>
                  <span className="badge-tag optimal">{location.lat !== null ? 'Updating live' : 'Location unavailable'}</span>
                </div>

                {/* Cargo Transit Route Stepper */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--bg-surface)', padding: '0.75rem 1.25rem', borderRadius: 12, marginBottom: '1rem', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--accent-green)' }}>
                    {deviceOnline ? 'Device online' : 'Device offline'}
                  </div>
                  <div style={{ height: 2, flex: 1, background: '#10b981', margin: '0 1rem' }}></div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--primary-blue)' }}>
                    {location.lat !== null ? 'GPS fix available' : 'GPS unavailable'}
                  </div>
                  <div style={{ height: 2, flex: 1, background: 'var(--border-color)', margin: '0 1rem' }}></div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                    {locationHistory.length > 1 ? 'Route points recorded' : 'No route recorded'}
                  </div>
                </div>

                <div className="map-container-wrapper" style={{ height: '320px', borderRadius: '16px', overflow: 'hidden' }}>
                  <MapContainer center={hasLocation ? currentPos : [20.5937, 78.9629]} zoom={hasLocation ? 13 : 5} style={{ height: '100%', width: '100%' }}>
                    <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                    {hasLocation && (
                      <Marker position={currentPos} icon={cargoIcon}>
                        <Popup>
                          <strong>Monitored device</strong><br />
                          Current Temp: {safeFixed(telemetry.temp, 1)}°C<br />
                          Status: {temperatureLabel}
                        </Popup>
                      </Marker>
                    )}
                    {locationHistory.length > 1 && <Polyline positions={locationHistory} color="#2563eb" weight={4} />}
                    {hasLocation && <MapRecenter center={currentPos} />}
                  </MapContainer>
                </div>
              </div>

              {/* Package Thermal Telemetry Stats */}
              <div className="dashboard-panel">
                <h3 className="panel-title">Real-Time Package Environment</h3>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                  {/* Temperature Gauge Card */}
                  <div style={{ padding: '1.1rem', background: 'var(--bg-surface)', borderRadius: '14px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                      <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 700 }}>Ambient Cargo Temperature</span>
                      <strong style={{ fontSize: '1.35rem', fontWeight: 900, color: telemetry.temp > 15 ? '#ef4444' : '#10b981' }}>
                        {safeFixed(telemetry.temp, 1)}°C
                      </strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      <span>ESP32 Sensor: SENS-DHT22-01 (ECDSA Signed)</span>
                      <span className={`badge-pill ${temperatureLabel === 'Within 2–8°C target' ? 'green' : 'red'}`} style={{ fontSize: '0.68rem' }}>
                        {temperatureLabel}
                      </span>
                    </div>
                  </div>

                  {/* Humidity Gauge Card */}
                  <div style={{ padding: '1.1rem', background: 'var(--bg-surface)', borderRadius: '14px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                      <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 700 }}>Container Relative Humidity</span>
                      <strong style={{ fontSize: '1.35rem', fontWeight: 900, color: 'var(--text-main)' }}>
                        {safeFixed(telemetry.hum, 1)}% RH
                      </strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      <span>Threshold: 40% - 65% RH Baseline</span>
                      <span className="badge-pill green" style={{ fontSize: '0.68rem' }}>{telemetry.hum === null ? 'No reading' : telemetry.hum >= 40 && telemetry.hum <= 65 ? 'Within stated range' : 'Outside stated range'}</span>
                    </div>
                  </div>

                  {/* Power & Quality Card */}
                  <div style={{ padding: '1.1rem', background: 'var(--bg-surface)', borderRadius: '14px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                      <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 700 }}>Cargo Quality & Power</span>
                      <strong style={{ fontSize: '1.15rem', fontWeight: 800, color: '#10b981' }}>
                        {deviceOnline && telemetry.battery !== null ? `${telemetry.battery}% Battery` : 'Battery unavailable'}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      <span>Model output from latest validated packet</span>
                      <span className="badge-pill green" style={{ fontSize: '0.68rem' }}>{shelfLife === null ? 'Risk unavailable' : `${(shelfLife * 100).toFixed(1)}% estimated risk`}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : activeTab === 'AI Insights' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>PyTorch ML Spoilage Degradation Engine</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>PyTorch classifier trained on generated cold-chain scenarios; field validation is pending.</p>
              </div>
              <span className="badge-tag optimal">Synthetic-data cross-validation recorded</span>
            </div>

            {/* Benchmark Metrics Row */}
            <div className="telemetry-kpi-row" style={{ marginBottom: '1.25rem' }}>
              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/></svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">Pending</div>
                  <div className="telemetry-kpi-lbl">Field Precision & Recall</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">Pending</div>
                  <div className="telemetry-kpi-lbl">Field F1 Score</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">Pending</div>
                  <div className="telemetry-kpi-lbl">Field ROC-AUC</div>
                </div>
              </div>
            </div>

            <div className="grid-2col">
              <div className="dashboard-panel">
                <h3 className="panel-title">Model Risk Assessment</h3>
                <div style={{ padding: '1rem 0' }}>
                  <div style={{ fontSize: '2.5rem', fontWeight: 800, color: telemetry.temp > 15 ? '#ef4444' : '#10b981' }}>
                    {deviceOnline && shelfLife !== null ? `${(shelfLife * 100).toFixed(1)}%` : '--%'}
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>Predicted Cargo Spoilage Risk Probability</p>
                  <div style={{ height: 10, background: 'var(--bg-surface)', borderRadius: 5, marginTop: '1rem', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: deviceOnline && shelfLife !== null ? `${shelfLife * 100}%` : '0%', background: shelfLife !== null && shelfLife >= 0.5 ? '#ef4444' : '#10b981', transition: 'width 0.5s ease' }}></div>
                  </div>
                </div>
              </div>

              <div className="dashboard-panel">
                <h3 className="panel-title">Cold-Chain Degradation Parameters</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginTop: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span>Example Storage Target:</span>
                    <strong>2.0°C to 8.0°C (Pharma / Vaccine)</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span>Mean Kinetic Temperature:</span>
                    <strong>Not calculated</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span>Current Sensor Reading:</span>
                    <strong style={{ color: temperatureLabel === 'Within 2–8°C target' ? '#10b981' : '#ef4444' }}>{safeFixed(telemetry.temp, 1)}°C ({temperatureLabel})</strong>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : activeTab === 'Contracts' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>EVM Smart Contract & Multi-Sig Oracle Engine</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Local escrow; device signatures are checked by the Python backend before oracle votes.</p>
              </div>
              <div className="live-pulse-badge" style={{ backgroundColor: deviceOnline ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)', color: deviceOnline ? '#10b981' : '#ef4444', borderColor: deviceOnline ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)' }}>
                <span className="pulse-dot" style={{ backgroundColor: deviceOnline ? '#10b981' : '#ef4444' }}></span>
                <span>{blockchainInfo.connected ? `Local EVM connected • ${contractState}` : 'Local EVM disconnected'}</span>
              </div>
            </div>

            {/* Smart Contract Flow & Escrow Vault Card */}
            <div className="dashboard-panel" style={{ marginBottom: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h3 className="panel-title" style={{ margin: 0 }}>Smart Contract Parametric Flow</h3>
                <span className="badge-tag optimal">DeInsure local escrow</span>
              </div>

              <ContractFlow state={contractState} />

              <div className="contract-info-box" style={{ padding: '1.1rem 1.35rem' }}>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.2rem' }}>DeInsure Contract Address (local Hardhat)</div>
                  <div className="contract-id-text" style={{ fontSize: '0.92rem', color: 'var(--primary-blue)' }}>{blockchainInfo.address}</div>
                </div>
                <button className="copy-btn" onClick={() => handleCopy(blockchainInfo.address)}>Copy Address</button>
              </div>
            </div>

            {/* Escrow Vault Details & Multi-Sig Oracle Nodes */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1.5rem' }}>
              {/* Escrow Parameters */}
              <div className="dashboard-panel">
                <h3 className="panel-title">Escrow Vault Parameters</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.65rem 0.85rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Coverage Escrow Amount:</span>
                    <strong style={{ fontSize: '0.88rem', color: 'var(--accent-green)' }}>{coverageEth === null ? 'Unavailable' : `${coverageEth} ETH (local)`}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.65rem 0.85rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Policy Premium:</span>
                    <strong style={{ fontSize: '0.88rem' }}>{premiumLabel}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.65rem 0.85rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>On-Chain Verification:</span>
                    <strong style={{ fontSize: '0.88rem', fontFamily: 'monospace' }}>Python ECDSA verification + 3 oracle votes</strong>
                  </div>
                </div>
              </div>

              {/* Multi-Sig Oracle Nodes */}
              <div className="dashboard-panel">
                <h3 className="panel-title">Local Oracle Voting</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.55rem 0.75rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>Oracle A (signature gate)</div>
                      <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{blockchainInfo.oracles[0] || 'Unavailable'}</div>
                    </div>
                    <span className="badge-tag" style={{ fontSize: '0.68rem' }}>{blockchainInfo.oracles[0] ? 'Configured' : 'Unavailable'}</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.55rem 0.75rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>Oracle B (ML risk check)</div>
                      <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{blockchainInfo.oracles[1] || 'Unavailable'}</div>
                    </div>
                    <span className="badge-tag" style={{ fontSize: '0.68rem' }}>{blockchainInfo.oracles[1] ? 'Configured' : 'Unavailable'}</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.55rem 0.75rem', background: 'var(--bg-surface)', borderRadius: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>Oracle C (thermal check)</div>
                      <div style={{ fontSize: '0.7rem', fontFamily: 'monospace', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{blockchainInfo.oracles[2] || 'Unavailable'}</div>
                    </div>
                    <span className="badge-tag" style={{ fontSize: '0.68rem' }}>{blockchainInfo.oracles[2] ? 'Configured' : 'Unavailable'}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : activeTab === 'Settings' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>Hardware & Oracle Settings</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Current local settings are shown for reference; changing the device or policy requires a code change.</p>
              </div>
            </div>

            <div className="dashboard-panel">
              <h3 className="panel-title">Sensor Baseline Thresholds</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Max Temperature Safety Threshold (°C)</label>
                  <input type="number" value="15.0" readOnly aria-label="Current claim temperature threshold" style={{ width: '100%', padding: '0.5rem', borderRadius: 8, border: '1px solid var(--border-color)', marginTop: '0.25rem' }} />
                </div>
              </div>
            </div>
          </section>
        ) : activeTab === 'Alerts' ? (
          <section className="alerts-view-container">
            <div className="alerts-header">
              <div>
                <h2>Live Hardware Alerts & Notifications Center</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Real-time security and anomaly alerts detected on physical ESP32 cargo unit</p>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button className="btn-sidebar-footer" style={{ width: 'auto', padding: '0.45rem 1.1rem', fontSize: '0.8rem' }} onClick={() => setAlerts(prev => prev.map(a => ({ ...a, read: true })))}>
                  Mark All Read
                </button>
                <button className="btn-trigger-reset" style={{ padding: '0.45rem 1.1rem', fontSize: '0.8rem', background: 'var(--bg-surface)', border: '1px solid var(--border-color)', color: 'var(--text-main)' }} onClick={() => setAlerts([])}>
                  Clear History
                </button>
              </div>
            </div>

            {/* KPI Summary Cards Grid */}
            <div className="alerts-kpi-grid">
              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">{alerts.length} Recorded</div>
                  <div className="telemetry-kpi-lbl">Total Logged Security Alerts</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#ef4444' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0zM12 9v4m0 4h.01"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">{alerts.filter(a => a.level === 'Critical').length} Critical</div>
                  <div className="telemetry-kpi-lbl">Thermal Threshold Violations</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">{unreadAlertsCount} Unread</div>
                  <div className="telemetry-kpi-lbl">Pending Operator Action</div>
                </div>
              </div>
            </div>

            {/* Alert Category Filter Pills */}
            <div className="alert-filter-bar">
              <div className="alert-filter-pills">
                {['All', 'Critical', 'Warning', 'Info'].map(cat => (
                  <button
                    key={cat}
                    className={`alert-filter-btn ${alertFilter === cat ? 'active' : ''}`}
                    onClick={() => setAlertFilter(cat)}
                  >
                    {cat} {cat === 'All' ? `(${alerts.length})` : `(${alerts.filter(a => a.level === cat).length})`}
                  </button>
                ))}
              </div>
            </div>

            {/* Alert Cards Container */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {alerts.length === 0 ? (
                <div className="dashboard-panel" style={{ textAlign: 'center', padding: '3.5rem 2rem' }}>
                  <h4 style={{ fontSize: '1.1rem', marginBottom: '0.4rem' }}>No Active Security Alerts</h4>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: 0 }}>All hardware sensor streams are operating within optimal baseline parameters.</p>
                </div>
              ) : (
                alerts
                  .filter(a => alertFilter === 'All' || a.level === alertFilter)
                  .map(alert => {
                    const levelClass = alert.level === 'Critical' ? 'critical' : alert.level === 'Warning' ? 'warning' : 'info'
                    return (
                      <div key={alert.id} className={`alert-item-card ${levelClass} ${!alert.read ? 'unread' : ''}`}>
                        <div className={`alert-item-icon ${levelClass}`}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            {alert.level === 'Critical' ? (
                              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0zM12 9v4m0 4h.01"/>
                            ) : alert.level === 'Warning' ? (
                              <path d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
                            ) : (
                              <path d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                            )}
                          </svg>
                        </div>

                        <div className="alert-item-content">
                          <div className="alert-item-header">
                            <span className="alert-item-title">{alert.title}</span>
                            <span className="alert-item-time">{alert.time}</span>
                          </div>
                          <span className="alert-item-detail">{alert.detail}</span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                          <span className={`badge-tag ${alert.level === 'Critical' ? 'danger' : alert.level === 'Warning' ? 'warning' : 'optimal'}`}>
                            {alert.level}
                          </span>
                          <button
                            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.1rem', padding: '0.2rem' }}
                            title="Dismiss Alert"
                            onClick={() => setAlerts(prev => prev.filter(a => a.id !== alert.id))}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    )
                  })
              )}
            </div>
          </section>
        ) : activeTab === 'Telemetry' ? (
          <section className="telemetry-view-container">
            {/* KPI Summary Cards */}
            <div className="telemetry-kpi-row">
              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M13 10V3L4 14h7v7l9-11h-7z"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">{telemetryLogs.length} Packets</div>
                  <div className="telemetry-kpi-lbl">Total Recorded Telemetry Logs</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">Signed telemetry</div>
                  <div className="telemetry-kpi-lbl">ECDSA secp256k1 Signed</div>
                </div>
              </div>

              <div className="telemetry-kpi-card">
                <div className="telemetry-kpi-icon" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b' }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M14 14.76V3.5a2.5 2.5 0 00-5 0v11.26a4.5 4.5 0 105 0z"/>
                  </svg>
                </div>
                <div>
                  <div className="telemetry-kpi-val">{deviceOnline ? `${safeFixed(telemetry.temp, 1)}°C` : 'Offline'} / {deviceOnline && telemetry.battery !== null ? `${telemetry.battery}%` : 'Battery unavailable'}</div>
                  <div className="telemetry-kpi-lbl">Current ESP32 Sensor State</div>
                </div>
              </div>
            </div>

            {/* Table Card Container */}
            <div className="telemetry-table-card">
              <div className="telemetry-table-topbar">
                <div className="telemetry-table-title">
                  <h3>Recorded Telemetry Log</h3>
                  <div className="live-pulse-badge">
                    <span className="pulse-dot"></span>
                    <span>{telemetrySourceLabel(telemetrySource)}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="table-search-input"
                    placeholder="Search log by status/time..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                  <button className="btn-export-csv-gradient" onClick={downloadCSV}>
                    Export CSV
                  </button>
                </div>
              </div>

              <div className="telemetry-responsive-table">
                <table className="styled-telemetry-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Date</th>
                      <th>Temp (°C)</th>
                      <th>Humidity</th>
                      <th>GPS Coordinates</th>
                      <th>ECDSA Signature</th>
                      <th>Security Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLogs.length === 0 ? (
                      <tr>
                        <td colSpan="7" style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
                          Connecting to ESP32 physical sensor stream...
                        </td>
                      </tr>
                    ) : (
                      (showTelemetryHistory ? filteredLogs : filteredLogs.slice(0, 1)).map(log => (
                        <tr key={log.id}>
                          <td style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--primary-blue)' }}>
                            {log.time}
                          </td>
                          <td style={{ color: 'var(--text-secondary)' }}>{log.date}</td>
                          <td style={{ fontWeight: 800, color: (log.temp || 0) > 15 ? '#ef4444' : 'var(--text-main)' }}>
                            {safeFixed(log.temp, 1)}°C
                          </td>
                          <td>{safeFixed(log.hum, 1)}%</td>
                          <td style={{ fontFamily: 'monospace', fontSize: '0.8rem', fontWeight: 600 }}>
                            {log.lat !== null && log.lng !== null ? `${safeFixed(log.lat, 4)}° N, ${safeFixed(log.lng, 4)}° E` : 'GPS Unavailable'}
                          </td>
                          <td>
                            <div
                              className="sig-chip"
                              title="Click to copy full ECDSA signature"
                              onClick={() => handleCopy(log.sig)}
                            >
                              <span>Key:</span>
                              <span>{log.sig.slice(0, 12)}...</span>
                            </div>
                          </td>
                          <td>
                            <span className={`badge-tag ${log.status === 'Optimal' ? 'optimal' : 'danger'}`}>
                              <span className="pulse-dot" style={{ width: 5, height: 5, backgroundColor: log.status === 'Optimal' ? '#10b981' : '#ef4444' }}></span>
                              {log.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Bottom Middle History Dropdown Accordion Toggle Button */}
              {filteredLogs.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color)' }}>
                  <button
                    className="btn-toggle-history"
                    onClick={() => setShowTelemetryHistory(prev => !prev)}
                    title="Toggle Telemetry Log History"
                  >
                    <span>
                      {showTelemetryHistory
                        ? 'Hide Telemetry History'
                        : `Show Telemetry History (${filteredLogs.length} Packets)`
                      }
                    </span>
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      style={{
                        transform: showTelemetryHistory ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
                      }}
                    >
                      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Dribbble Hero Telemetry Card for Mobile View */}
            <section className="dribbble-mobile-hero">
              <div className="hero-glass-card">
                <div className="hero-card-header">
                  <div className="hero-device-chip">
                    <span className={`status-dot ${!deviceOnline ? 'offline' : ''}`}></span>
                    <span>{deviceOnline ? 'ESP32 Node Online' : 'Device Offline'}</span>
                  </div>
                  <span className={`hero-status-pill ${telemetry.temp > 15 ? 'danger' : 'optimal'}`}>
                    {temperatureLabel}
                  </span>
                </div>

                <div className="hero-main-temp">
                  <div className="hero-temp-value">
                    {deviceOnline && telemetry.temp !== null ? safeFixed(telemetry.temp, 1) : '--'}
                    <span className="hero-unit">°C</span>
                  </div>
                  <div className="hero-temp-label">Live Cold-Chain Telemetry</div>
                </div>

                {/* Integrated 3-Stat Bottom Bar */}
                <div className="hero-bottom-stats">
                  <div className="hero-stat-item">
                    <span className="hero-stat-lbl">Humidity</span>
                    <span className="hero-stat-val">{deviceOnline && telemetry.hum !== null ? `${safeFixed(telemetry.hum, 1)}%` : '--'}</span>
                  </div>
                  <div className="hero-stat-divider"></div>
                  <div className="hero-stat-item">
                    <span className="hero-stat-lbl">Battery</span>
                    <span className="hero-stat-val">{deviceOnline && telemetry.battery !== null ? `${telemetry.battery}%` : '--'}</span>
                  </div>
                  <div className="hero-stat-divider"></div>
                  <div className="hero-stat-item">
                    <span className="hero-stat-lbl">Escrow Policy</span>
                    <span className="hero-stat-val" style={{ color: '#10b981' }}>{contractState}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Stat Cards Grid */}
            <section className="stats-grid">
              {/* Card 0: Device Status (ON / OFF) */}
              <div className="stat-card">
                <div className="stat-header">
                  <div className="stat-icon" style={{ background: deviceOnline ? 'rgba(16, 185, 129, 0.12)' : 'var(--primary-blue-light)', color: deviceOnline ? '#10b981' : 'var(--primary-blue)' }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M18.36 6.64a9 9 0 11-12.73 0"/>
                      <line x1="12" y1="2" x2="12" y2="12"/>
                    </svg>
                  </div>
                  <div className="stat-title">Device Status</div>
                </div>
                <div className="stat-value" style={{ color: deviceOnline ? '#10b981' : 'var(--text-muted)' }}>
                  {deviceOnline ? 'ON' : 'OFF'}
                </div>
                <div className="stat-footer">
                  <div className="stat-subtitle">Status<br/><strong>{deviceOnline ? 'ESP32 Microcontroller ON' : 'Hardware Disconnected'}</strong></div>
                </div>
              </div>

              {/* Card 1: Temperature */}
              <div className="stat-card">
                <div className="stat-header">
                  <div className="stat-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M14 14.76V3.5a2.5 2.5 0 00-5 0v11.26a4.5 4.5 0 105 0z"/>
                    </svg>
                  </div>
                  <div className="stat-title">Temperature</div>
                </div>
                <div className="stat-value" style={{ color: deviceOnline && telemetry.temp !== null ? 'var(--text-main)' : 'var(--text-muted)' }}>
                  {deviceOnline && telemetry.temp !== null ? `${safeFixed(telemetry.temp, 1)}°C` : '--°C'}
                </div>
                <div className="stat-footer">
                  <div className="stat-subtitle">Status<br/><strong>{deviceOnline ? 'Live Sensor Data' : 'Device Offline'}</strong></div>
                  <svg className="sparkline-svg" viewBox="0 0 100 30">
                    <path className="sparkline-path" d={generateSparkline(tempHistory)} />
                  </svg>
                </div>
              </div>

              {/* Card 2: Humidity */}
              <div className="stat-card">
                <div className="stat-header">
                  <div className="stat-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z"/>
                    </svg>
                  </div>
                  <div className="stat-title">Humidity</div>
                </div>
                <div className="stat-value" style={{ color: deviceOnline && telemetry.hum !== null ? 'var(--text-main)' : 'var(--text-muted)' }}>
                  {deviceOnline && telemetry.hum !== null ? `${safeFixed(telemetry.hum, 1)}%` : '--%'}
                </div>
                <div className="stat-footer">
                  <div className="stat-subtitle">Status<br/><strong>{deviceOnline ? 'Live Sensor Data' : 'Device Offline'}</strong></div>
                  <svg className="sparkline-svg" viewBox="0 0 100 30">
                    <path className="sparkline-path" d={generateSparkline(humHistory)} />
                  </svg>
                </div>
              </div>

              {/* Card 3: Battery Level */}
              <div className="stat-card">
                <div className="stat-header">
                  <div className="stat-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="1" y="6" width="18" height="12" rx="2"/>
                      <path d="M23 11v2"/>
                    </svg>
                  </div>
                  <div className="stat-title">Battery Level</div>
                </div>
                <div className="stat-value" style={{ color: deviceOnline ? 'var(--text-main)' : 'var(--text-muted)' }}>
                  {deviceOnline && telemetry.battery !== null ? `${telemetry.battery}%` : 'Unavailable'}
                </div>
                <div className="stat-footer" style={{ flexDirection: 'column', alignItems: 'flex-start', width: '100%' }}>
                  <div className="stat-subtitle">Status: <strong>{deviceOnline && telemetry.battery !== null ? 'Live battery estimate' : 'No battery reading'}</strong></div>
                  <div className="battery-progress-bar">
                    <div className="battery-progress-fill" style={{ width: deviceOnline && telemetry.battery !== null ? `${telemetry.battery}%` : '0%', backgroundColor: deviceOnline && telemetry.battery !== null ? '#10b981' : '#64748b' }}></div>
                  </div>
                </div>
              </div>
            </section>

            {/* Middle Row Layout */}
            <section className="middle-grid">
              {/* Panel 1: AI Degradation Model */}
              <div className="dashboard-panel">
                <div className="panel-title">AI Degradation Model</div>
                <div className="radial-container">
                  <svg className="radial-svg" viewBox="0 0 160 160">
                    <defs>
                      <linearGradient id="blueGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#60a5fa" />
                      </linearGradient>
                    </defs>
                    <circle className="radial-bg" cx="80" cy="80" r="70" />
                    <circle
                      className="radial-progress"
                      cx="80"
                      cy="80"
                      r="70"
                      style={{ strokeDashoffset: deviceOnline ? strokeDashoffset : circumference }}
                    />
                  </svg>
                  <div className="radial-content">
                    <div className="radial-value">{deviceOnline && shelfLife !== null ? `${(shelfLife * 100).toFixed(1)}%` : '--%'}</div>
                    <div className="radial-label">Spoilage Risk</div>
                    <div className={`radial-badge ${deviceOnline && shelfLife !== null && shelfLife >= 0.5 ? 'danger' : ''}`} style={{ backgroundColor: !deviceOnline ? 'rgba(100, 116, 139, 0.12)' : undefined, color: !deviceOnline ? '#64748b' : undefined }}>
                      <span className="status-dot" style={{ width: 6, height: 6, backgroundColor: !deviceOnline ? '#64748b' : shelfLife !== null && shelfLife >= 0.5 ? '#ef4444' : '#10b981' }}></span>
                      <span>{!deviceOnline ? 'Offline' : shelfLife === null ? 'Unknown' : shelfLife >= 0.5 ? 'High risk' : 'Low risk'}</span>
                    </div>
                  </div>
                </div>
                <div className="panel-footer-note">
                  {deviceOnline ? 'PyTorch risk estimate from validated telemetry' : 'Waiting for live hardware sensor stream...'}
                </div>
              </div>

              {/* Panel 2: Smart Contract State */}
              <div className="dashboard-panel">
                <div className="panel-title">Smart Contract State</div>

                <ContractFlow state={contractState} />

                <div className="contract-info-box">
                  <div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>DeInsure Smart Contract Address</div>
                    <div className="contract-id-text">{blockchainInfo.address}</div>
                  </div>
                  <button className="copy-btn" onClick={() => handleCopy(blockchainInfo.address)} title="Copy Address">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>
                    </svg>
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.75rem' }}>
                  <span>Last Updated: {deviceOnline ? 'Just now' : 'Standby'}</span>
                  <span>↻ Syncing EVM Node</span>
                </div>

                <div style={{ marginTop: '0.75rem', background: 'var(--bg-surface)', padding: '0.65rem 0.9rem', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                    <div>
                      <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-main)' }}>Local Oracle Votes</div>
                      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Signature gate + ML + thermal votes required</div>
                    </div>
                  </div>
                  <span className="badge-tag optimal" style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem' }}>{contractState}</span>
                </div>
              </div>

              {/* Panel 3: Quick Actions */}
              <div className="dashboard-panel">
                <div className="panel-title">Quick Actions</div>
                <div className="actions-list">
                  <a className="action-item" onClick={() => setActiveTab('Telemetry')}>
                    <div className="action-content">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M13 10V3L4 14h7v7l9-11h-7z"/>
                      </svg>
                      <span>View Live Telemetry</span>
                    </div>
                    <span>›</span>
                  </a>

                  <a className="action-item" onClick={downloadCSV}>
                    <div className="action-content">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                      </svg>
                      <span>Generate Report</span>
                    </div>
                    <span>›</span>
                  </a>

                  <a className="action-item" onClick={() => setActiveTab('Contracts')}>
                    <div className="action-content">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                      </svg>
                      <span>View Contract</span>
                    </div>
                    <span>›</span>
                  </a>

                  <a className="action-item" onClick={downloadCSV}>
                    <div className="action-content">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
                      </svg>
                      <span>Export Data</span>
                    </div>
                    <span>›</span>
                  </a>
                </div>
              </div>
            </section>

            {/* Bottom Section: REAL-WORLD MAP CENTERED ON INDIA */}
            <section className="map-panel">
              <div className="map-header">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.5">
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/>
                  <circle cx="12" cy="10" r="3"/>
                </svg>
                <div className="map-title">Live Physical ESP32 Geolocation Node (India)</div>
              </div>

              <div className="map-container" style={{ height: 380, position: 'relative', overflow: 'hidden', borderRadius: '16px' }}>
                {/* Floating Location Overlay Card */}
                <div className="map-overlay-card" style={{ position: 'absolute', top: '5.25rem', left: '0.85rem', zIndex: 1000, background: 'var(--bg-card)', padding: '0.85rem 1.15rem', borderRadius: '14px', border: '1px solid var(--border-color)', boxShadow: '0 4px 15px rgba(0,0,0,0.1)' }}>
                  <h5 style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.25rem', textTransform: 'uppercase' }}>ESP32 Physical Device Location</h5>
                  <p style={{ fontFamily: 'monospace', fontSize: '0.88rem', fontWeight: 'bold', margin: '0.1rem 0' }}>
                    Lat: {deviceOnline && location.lat !== null ? `${safeFixed(location.lat, 4)}° N` : '--'}
                  </p>
                  <p style={{ fontFamily: 'monospace', fontSize: '0.88rem', fontWeight: 'bold', margin: '0.1rem 0' }}>
                    Lng: {deviceOnline && location.lng !== null ? `${safeFixed(location.lng, 4)}° E` : '--'}
                  </p>
                  <div style={{ fontSize: '0.7rem', color: deviceOnline && location.lat !== null ? 'var(--accent-green)' : '#ef4444', fontWeight: 600, marginTop: '0.35rem' }}>
                    {deviceOnline && location.lat !== null ? 'Live GPS satellite fix' : deviceOnline ? 'Device online; GPS fix unavailable' : 'Device offline'}
                  </div>
                </div>

                {/* GPS NOT CONNECTED WARNING OVERLAY (DEVICE ONLINE BUT NO GPS FIX) */}
                {deviceOnline && location.lat === null && (
                  <div className="map-warning-overlay">
                    <div className="warning-overlay-icon amber">
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="10"/>
                        <line x1="12" y1="8" x2="12" y2="12"/>
                        <line x1="12" y1="16" x2="12.01" y2="16"/>
                      </svg>
                    </div>
                    <h4 className="warning-overlay-title amber">
                      GPS fix unavailable
                    </h4>
                    <p className="warning-overlay-desc">
                      ESP32 is online but has not reported valid coordinates. Check GPS power, wiring, and sky view.
                    </p>
                  </div>
                )}

                {/* DEVICE OFFLINE WARNING OVERLAY */}
                {!deviceOnline && (
                  <div className="map-warning-overlay">
                    <div className="warning-overlay-icon red">
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="4" y="4" width="16" height="16" rx="3"/>
                        <path d="M9 9h6v6H9z"/>
                        <path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/>
                        <line x1="2" y1="2" x2="22" y2="22" stroke="#dc2626" strokeWidth="2.5"/>
                      </svg>
                    </div>
                    <h4 className="warning-overlay-title red">
                      Hardware Device Offline
                    </h4>
                    <p className="warning-overlay-desc">
                      Waiting for signed device telemetry...
                    </p>
                  </div>
                )}

                {/* REAL-WORLD MAP CONTAINER CENTERED IN INDIA */}
                <MapContainer
                  key="main-dashboard-map"
                  center={deviceOnline && location.lat !== null ? [location.lat, location.lng] : [20.5937, 78.9629]}
                  zoom={deviceOnline && location.lat !== null ? 10 : 5}
                  scrollWheelZoom={true}
                  style={{ width: '100%', height: '380px', borderRadius: '16px', zIndex: 1 }}
                >
                  <MapRecenter center={deviceOnline && location.lat !== null ? [location.lat, location.lng] : [20.5937, 78.9629]} />

                  {/* High-End CartoDB Professional Tile Layer */}
                  <TileLayer
                    attribution='&copy; <a href="https://carto.com/">CARTO</a>'
                    url={theme === 'dark'
                      ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
                      : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
                    }
                  />

                  {/* ONLY RENDER MARKER WHEN DEVICE IS ONLINE AND GPS LOCATION IS VALID */}
                  {deviceOnline && location.lat !== null && location.lng !== null && (
                    <Marker position={[location.lat, location.lng]} icon={cargoIcon}>
                      <Popup>
                        <strong>Physical ESP32 Cargo Unit #1 (India)</strong><br/>
                        Temp: {safeFixed(telemetry.temp, 1)}°C<br/>
                        Humidity: {safeFixed(telemetry.hum, 1)}%<br/>
                        Battery: {telemetry.battery ?? '--'}%<br/>
                        Lat: {safeFixed(location.lat, 4)}° N, Lng: {safeFixed(location.lng, 4)}° E
                      </Popup>
                    </Marker>
                  )}

                  {/* Live Device Movement Track Line */}
                  <Polyline
                    positions={locationHistory}
                    color="#2563eb"
                    weight={4}
                    opacity={0.85}
                    dashArray="6, 6"
                  />
                </MapContainer>
              </div>
            </section>
          </>
        )}
      </main>

      {/* FULLSCREEN ANIMATED SYSTEM SPECIFICATION & SHOWCASE MODAL */}
      {showDetailsModal && (
        <div className="details-modal-overlay" onClick={(e) => { if (e.target.className === 'details-modal-overlay') setShowDetailsModal(false) }}>
          <div className="details-modal-card">
            <button className="details-modal-close-btn" onClick={() => setShowDetailsModal(false)} title="Close Presentation">✕</button>

            {/* Modal Header */}
            <div style={{ marginBottom: '2rem' }}>
              <span className="badge-tag optimal" style={{ marginBottom: '0.75rem' }}>De-Insure v2.4 Enterprise Architecture</span>
              <h2 style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--text-main)', letterSpacing: '-0.02em' }}>
                Autonomous Parametric Cold-Chain Insurance Platform
              </h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', marginTop: '0.4rem', maxWidth: 850 }}>
                Eliminating manual claim friction through signed device telemetry, PyTorch ML degradation scoring, and EVM smart contract escrow.
              </p>
            </div>

            {/* Section 1: End-to-End System Architecture Diagram */}
            <div className="dashboard-panel" style={{ marginBottom: '2rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                <h3 className="panel-title" style={{ margin: 0 }}>System Data Flow & Cloud Architecture</h3>
                <span className="badge-tag" style={{ background: 'var(--primary-blue-light)', color: 'var(--primary-blue)' }}>Prototype Data Flow</span>
              </div>
              <ol className="architecture-flow" aria-label="Implemented prototype data flow">
                {['ESP32 signed telemetry', telemetrySource === 'serial' ? 'USB serial transport' : telemetrySource === 'aws_iot' ? 'AWS IoT Core over TLS' : 'USB or AWS IoT transport', 'Python validation and SQLite', 'ML and thermal policy checks', 'Local Hardhat EVM escrow'].map(step => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '0.75rem' }}>
                Implemented local prototype architecture. Physical-device and field performance require separate validation.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1rem', marginTop: '1.25rem' }}>
                <div style={{ background: 'var(--bg-surface)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary-blue)' }}>1. Hardware Sensor</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>ESP32 + DHT22 + GPS secp256k1 Signed</div>
                </div>
                <div style={{ background: 'var(--bg-surface)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary-blue)' }}>2. Telemetry Transport</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{telemetrySourceLabel(telemetrySource)}</div>
                </div>
                <div style={{ background: 'var(--bg-surface)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary-blue)' }}>3. AI Risk Server</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>PyTorch model; field accuracy unverified</div>
                </div>
                <div style={{ background: 'var(--bg-surface)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary-blue)' }}>4. Smart Contract</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Local EVM escrow and oracle voting</div>
                </div>
              </div>
            </div>

            {/* Section 2: Hardware Circuit & Sensors Spec */}
            <div className="dashboard-panel" style={{ marginBottom: '2rem' }}>
              <h3 className="panel-title">Hardware Components & Circuit Assembly</h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '1.75rem', alignItems: 'center' }}>
                <img
                  src="/esp32_hardware_sensors.jpg"
                  alt="ESP32 Microcontroller & Sensors"
                  className="showcase-hero-image"
                  style={{ maxHeight: 280, objectFit: 'cover' }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  <div style={{ padding: '0.85rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)' }}>ESP32-WROOM-32 Microcontroller</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>Dual-core 240MHz Tensilica LX6 with hardware cryptography acceleration for ECDSA signatures.</div>
                  </div>
                  <div style={{ padding: '0.85rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)' }}>DHT22 Digital Temperature & Humidity Sensor</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>Temperature and humidity sensor; accuracy and calibration require physical-device measurements.</div>
                  </div>
                  <div style={{ padding: '0.85rem 1.1rem', background: 'var(--bg-surface)', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)' }}>NEO-6M GPS Satellite Engine</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>56-channel engine communicating via UART2 (GPIO 16/17) providing real-time location lock across India.</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 3: Cold-Chain Industry Impact */}
            <div className="dashboard-panel" style={{ marginBottom: '2rem' }}>
              <h3 className="panel-title">How De-Insure Transforms Cold-Chain Cargo Insurance</h3>
              <div className="grid-2col" style={{ marginTop: '0.5rem' }}>
                <div style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: 16, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary-blue)', marginBottom: '0.35rem' }}>Local Claim Settlement</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    Local prototype settlement requires validated device telemetry and both risk checks before funds can move.
                  </div>
                </div>

                <div style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: 16, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary-blue)', marginBottom: '0.35rem' }}>Signed Device Telemetry</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    The ESP32 firmware signs each telemetry packet with a stored secp256k1 key. The backend rejects altered or replayed packets. The key is stored in firmware, not in a secure element.
                  </div>
                </div>

                <div style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: 16, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary-blue)', marginBottom: '0.35rem' }}>PyTorch AI Spoilage Prevention</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    Evaluates cumulative thermal degradation S(t). Triggers warnings to freight operators before cargo spoils completely, protecting vaccines and perishables.
                  </div>
                </div>

                <div style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: 16, border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary-blue)', marginBottom: '0.35rem' }}>Three Required Oracle Votes</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    The local contract requires the signature gate, ML risk check, and thermal check to approve the same telemetry record.
                  </div>
                </div>
              </div>
            </div>

            {/* Section 4: Team Members & Engineering Contributors */}
            <div className="dashboard-panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                <h3 className="panel-title" style={{ margin: 0 }}>Project Team Members & Contributors</h3>
                <button
                  className="btn-sidebar-footer"
                  style={{ width: 'auto', padding: '0.4rem 1rem', fontSize: '0.78rem' }}
                  onClick={() => setEditingTeam(prev => !prev)}
                >
                  {editingTeam ? 'Save Names' : 'Edit Names'}
                </button>
              </div>

              <div className="grid-3col">
                {teamMembers.map((member, idx) => (
                  <div key={member.id} style={{ background: 'var(--bg-surface)', padding: '1.25rem', borderRadius: '16px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    <div style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--primary-blue-light)', color: 'var(--primary-blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.9rem', fontWeight: 800 }}>
                      0{idx + 1}
                    </div>

                    {editingTeam ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <input
                          type="text"
                          value={member.name}
                          onChange={(e) => {
                            const val = e.target.value
                            setTeamMembers(prev => prev.map(m => m.id === member.id ? { ...m, name: val } : m))
                          }}
                          style={{ padding: '0.45rem 0.6rem', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--bg-card)', color: 'var(--text-main)', fontSize: '0.88rem', fontWeight: 700 }}
                          placeholder="Member Name"
                        />
                        <input
                          type="text"
                          value={member.role}
                          onChange={(e) => {
                            const val = e.target.value
                            setTeamMembers(prev => prev.map(m => m.id === member.id ? { ...m, role: val } : m))
                          }}
                          style={{ padding: '0.45rem 0.6rem', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--bg-card)', color: 'var(--text-secondary)', fontSize: '0.78rem' }}
                          placeholder="Role & Responsibilities"
                        />
                      </div>
                    ) : (
                      <div>
                        <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>{member.name}</div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--primary-blue)', fontWeight: 600, marginTop: '0.15rem' }}>{member.role}</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* WEB3 CRYPTO WALLET MODAL */}
      {showWalletModal && (
        <div className="modal-backdrop" onClick={() => setShowWalletModal(false)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <div style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  background: 'rgba(37, 99, 235, 0.12)',
                  color: 'var(--primary-blue)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <rect x="2" y="4" width="20" height="16" rx="3"/>
                    <path d="M16 12h.01"/>
                    <path d="M18 8v8"/>
                  </svg>
                </div>
                <div>
                  <h3 className="modal-title" style={{ fontSize: '1.15rem', margin: 0 }}>Crypto Wallet Escrow</h3>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>On-Chain Parametric Policy Vault Signer</div>
                </div>
              </div>
              <button className="modal-close" onClick={() => setShowWalletModal(false)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18"/>
                  <line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>

            <div className="modal-body" style={{ padding: '1.25rem' }}>
              {walletConnected ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{
                    background: 'var(--bg-surface)',
                    padding: '1.1rem',
                    borderRadius: 14,
                    border: '1px solid var(--border-color)'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>Connected Account</span>
                      <span className="badge-pill green" style={{ fontSize: '0.7rem' }}>Active Signer</span>
                    </div>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.85rem', fontWeight: 800, color: 'var(--text-main)', wordBreak: 'break-all' }}>
                      {walletAddress}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <div style={{ background: 'var(--bg-surface)', padding: '0.9rem', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Network</div>
                      <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--primary-blue)', marginTop: '0.2rem' }}>{networkName}</div>
                    </div>
                    <div style={{ background: 'var(--bg-surface)', padding: '0.9rem', borderRadius: 12, border: '1px solid var(--border-color)' }}>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Balance</div>
                      <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--accent-green)', marginTop: '0.2rem' }}>{walletBalance} ETH</div>
                    </div>
                  </div>

                  <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '0.85rem 1rem', borderRadius: 12 }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#10b981', marginBottom: '0.15rem' }}>Wallet connected</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>The local policy uses its configured beneficiary; connecting this wallet does not change it.</div>
                  </div>

                  <button
                    onClick={handleDisconnectWallet}
                    style={{
                      width: '100%',
                      padding: '0.75rem',
                      borderRadius: 12,
                      background: 'rgba(239, 68, 68, 0.1)',
                      color: '#ef4444',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      fontWeight: 700,
                      cursor: 'pointer',
                      marginTop: '0.25rem'
                    }}
                  >
                    Disconnect Wallet
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  {/* Option 1: Browser Extension (MetaMask) or Download link */}
                  {window.ethereum ? (
                    <button
                      className="btn-action-primary"
                      disabled={walletConnecting}
                      onClick={() => handleConnectWallet('metamask')}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.6rem',
                        padding: '0.85rem',
                        borderRadius: 14,
                        width: '100%',
                        fontSize: '0.88rem',
                        fontWeight: 800
                      }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polygon points="12 2 2 7 12 12 22 7 12 2"/>
                        <polyline points="2 17 12 22 22 17"/>
                        <polyline points="2 12 12 17 22 12"/>
                      </svg>
                      {walletConnecting ? 'Connecting Browser Extension...' : 'Connect MetaMask Browser Extension'}
                    </button>
                  ) : (
                    <a
                      href="https://metamask.io/download/"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.6rem',
                        padding: '0.85rem',
                        borderRadius: 14,
                        width: '100%',
                        fontSize: '0.88rem',
                        fontWeight: 800,
                        background: 'var(--primary-blue)',
                        color: '#ffffff',
                        textDecoration: 'none'
                      }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>
                      </svg>
                      Get MetaMask Browser Extension
                    </a>
                  )}

                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textAlign: 'center', marginTop: '0.35rem' }}>
                    Automatic settlement: local Hardhat only. Wallet connection does not enable public-network payouts.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* App-Like Mobile Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav">
        {(userRole === 'client' ? [
          { name: 'Package Tracker & Insurance', label: 'Tracker', icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4' },
          { name: 'Alerts', label: 'Alerts', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9', badge: unreadAlertsCount },
          { name: 'Crypto Wallet', label: 'Wallet', icon: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z' }
        ] : [
          { name: 'Dashboard', label: 'Home', icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6' },
          { name: 'Telemetry', label: 'Telemetry', icon: 'M13 10V3L4 14h7v7l9-11h-7z' },
          { name: 'Contracts', label: 'Contract', icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
          { name: 'Alerts', label: 'Alerts', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9', badge: unreadAlertsCount },
          { name: 'AI Insights', label: 'Specs', icon: 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z' }
        ]).map(item => (
          <button
            key={item.name}
            className={`mobile-nav-btn ${activeTab === item.name ? 'active' : ''}`}
            onClick={() => {
              setActiveTab(item.name)
              if (item.name === 'Alerts') {
                setAlerts(prev => prev.map(a => ({ ...a, read: true })))
              }
            }}
          >
            <div className="mobile-nav-icon-wrapper">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={item.icon} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="mobile-nav-badge">{item.badge}</span>
              )}
            </div>
            <span className="mobile-nav-label">{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

export default App
