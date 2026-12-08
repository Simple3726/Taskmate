import type { Config } from 'tailwindcss'
import tailwindcssAnimate from 'tailwindcss-animate'

const config: Config = {
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Be Vietnam Pro"',
          'Inter',
          '"Segoe UI Variable"',
          'system-ui',
          '-apple-system',
          'sans-serif'
        ]
      },
      colors: {
        ocean: {
          primary: '#007AFF',
          hover: '#0062CC',
          tint: 'rgba(0, 122, 255, 0.10)',
          canvasTop: '#F5FAFF',
          canvasBottom: '#EAF3FF',
          blobSky: '#BAE6FD',
          blobBlue: '#BFDBFE'
        },
        ink: {
          primary: '#0F172A',
          secondary: '#475569',
          muted: '#64748B'
        },
        semantic: {
          danger: '#EF4444',
          warning: '#F59E0B',
          success: '#10B981'
        }
      },
      borderRadius: {
        window: '20px',
        settings: '16px',
        card: '14px',
        control: '10px',
        pill: '9999px'
      },
      boxShadow: {
        specular: 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 8px 30px rgba(15, 23, 42, 0.04)',
        spotlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.92), 0 20px 50px rgba(15, 23, 42, 0.16)',
        card: 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 1px 3px rgba(15, 23, 42, 0.04)',
        cardHover: 'inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 6px 18px rgba(0, 122, 255, 0.08)'
      }
    }
  },
  plugins: [tailwindcssAnimate]
}

export default config
