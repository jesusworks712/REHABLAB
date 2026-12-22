/** @type {import('tailwindcss').Config} */
// Paleta de RehabLab (rediseño dic. 2026). Las mismas cifras están como variables CSS en src/styles/index.css.
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Azul oscuro institucional: sidebar, banner, encabezados fuertes
        brand: {
          DEFAULT: '#1e3a5f',
          hover: '#2a4d7a',
          dark: '#152d4a',
        },
        // Azul brillante de acción: botones principales, enlaces, ítem activo
        accent: {
          DEFAULT: '#1a73e8',
          hover: '#1560bd',
        },
        ink: '#1a1a2e', // texto principal
        muted: '#6b7280', // texto secundario
        line: '#e5e7eb', // bordes de tarjetas
        canvas: '#f0f2f5', // fondo general
        primary: {
          50: '#eef7ff',
          100: '#d9edff',
          200: '#bcdfff',
          300: '#8ecbff',
          400: '#59aeff',
          500: '#1a73e8',
          600: '#1a7ae8',
          700: '#1558de',
          800: '#1847b4',
          900: '#193f8d',
          950: '#142856',
        },
        // Grises: se ajustan a los neutros del diseño (texto #1a1a2e, secundario #6b7280, bordes #e5e7eb)
        slate: {
          50: '#f8fafc',
          100: '#f0f2f5',
          200: '#e5e7eb',
          300: '#d1d5db',
          400: '#9ca3af',
          500: '#6b7280',
          600: '#4b5563',
          700: '#374151',
          800: '#1f2937',
          900: '#1a1a2e',
          950: '#0f0f1c',
        },
        // Estados
        success: {
          50: '#ecfdf5',
          100: '#d1fae5',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
        },
        warning: {
          50: '#fffbeb',
          100: '#fef3c7',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
        },
        danger: {
          50: '#fef2f2',
          100: '#fee2e2',
          500: '#ef4444',
          600: '#dc2626',
          700: '#b91c1c',
        },
        info: {
          50: '#eff6ff',
          100: '#dbeafe',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.06)',
        'card-hover': '0 4px 12px rgba(0,0,0,0.08), 0 2px 4px rgba(0,0,0,0.06)',
        topbar: '0 1px 3px rgba(0,0,0,0.05)',
      },
      width: {
        sidebar: '260px',
        rail: '72px',
      },
      padding: {
        sidebar: '260px',
        rail: '72px',
      },
      // IBM Plex Sans empaquetada en el proyecto (@fontsource, funciona sin internet)
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      // Curva de salida marcada: responde al instante y frena suave (menús, modales, botones)
      transitionTimingFunction: {
        out: 'cubic-bezier(0.23, 1, 0.32, 1)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        'slide-down': { from: { opacity: '0', transform: 'translateY(-6px)' }, to: { opacity: '1', transform: 'none' } },
        'scale-in': { from: { opacity: '0', transform: 'scale(0.95)' }, to: { opacity: '1', transform: 'scale(1)' } },
        'pulse-ring': {
          '0%': { transform: 'scale(1)', opacity: '1' },
          '50%': { transform: 'scale(1.15)', opacity: '0.7' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
        'count-up': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: {
        'fade-in': 'fade-in 180ms cubic-bezier(0.23, 1, 0.32, 1)',
        'slide-up': 'slide-up 220ms cubic-bezier(0.23, 1, 0.32, 1)',
        'slide-down': 'slide-down 200ms cubic-bezier(0.23, 1, 0.32, 1)',
        'scale-in': 'scale-in 200ms cubic-bezier(0.23, 1, 0.32, 1)',
        'pulse-ring': 'pulse-ring 2s ease-in-out infinite',
        shimmer: 'shimmer 1.6s linear infinite',
        'count-up': 'count-up 300ms cubic-bezier(0.23, 1, 0.32, 1)',
      },
    },
  },
  plugins: [],
}
