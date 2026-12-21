/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        'ceenai': {
          cyan: '#00D4D4',
          'cyan-light': '#00E5E5',
          'cyan-dark': '#00B8B8',
          blue: '#0099CC',
          'blue-light': '#33B5D9',
          'blue-dark': '#007799',
          navy: '#1E3A8A',
        }
      },
      animation: {
        'float': 'float 6s ease-in-out infinite',
        'pulse-slow': 'pulse 4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'booked-pop': 'bookedPop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'booked-halo': 'bookedHalo 0.45s ease-out both',
        'booked-dot': 'bookedDot 1s cubic-bezier(0.22, 1, 0.36, 1) both',
        'booked-wave': 'bookedWave 1.2s ease-out 0.3s both',
      },
      keyframes: {
        bookedPop: { '0%': { transform: 'scale(0.3)', opacity: '0' }, '100%': { transform: 'scale(1)', opacity: '1' } },
        bookedHalo: { '0%': { transform: 'scale(0.5)', opacity: '0' }, '100%': { transform: 'none', opacity: '1' } },
        bookedDot: {
          '0%': { transform: 'translate(var(--dx), var(--dy)) scale(0.2)', opacity: '0' },
          '25%': { opacity: '1' },
          '60%': { transform: 'translate(0, 0) scale(1.45)' },
          '100%': { transform: 'none', opacity: '1' },
        },
        bookedWave: { '0%': { transform: 'scale(0.85)', opacity: '0.8' }, '100%': { transform: 'scale(1.5)', opacity: '0' } },
        float: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-20px)' },
        }
      }
    },
  },
  plugins: [
    // Ask CeenAI light mode (rezhina 2026-12-03): the page is dark by default; `ailt:` styles apply inside `.ai-lt`.
    ({ addVariant }) => addVariant('ailt', '.ai-lt &'),
  ],
};
