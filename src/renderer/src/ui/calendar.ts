import { PHASE_EMOJI, PHASE_NAMES, moonPhasesInMonth, type MoonPhaseEvent } from '../domain/astro/phases'
import { computeMonth, TRANCHE_LABELS, type NightInfo } from '../domain/calendar'
import type { Place } from '../domain/place'
import {
  FORECAST_NIGHTS,
  summarizeNight,
  UNCERTAIN_FROM_NIGHT,
  weatherIcon,
  weatherLines,
  weatherSummary,
  type HourlyForecast,
  type NightWeather
} from '../domain/weather'
import { loadForecast } from '../services/weatherService'
import {
  formatParisTime,
  monthName,
  nightTitle,
  parisDayOf,
  sameDay,
  weekdayMondayFirst,
  type CalendarDay
} from '../domain/time'

interface CalendarElements {
  title: HTMLElement
  prev: HTMLButtonElement
  next: HTMLButtonElement
  today: HTMLButtonElement
  grid: HTMLElement
  detail: HTMLElement
}

export interface MoonCalendar {
  setPlace(place: Place): void
  /** Nuit sélectionnée (aujourd'hui par défaut). */
  selectedNight(): CalendarDay
}

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

const WINDOW_LABELS = {
  astronomical: 'Nuit astronomique',
  nautical: 'Nuit nautique (nuit astronomique absente ou de moins d’1 h)'
} as const

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** Barre de présence : fond = Lune couchée, segments clairs = Lune levée. */
function presenceBar(night: NightInfo): HTMLElement | null {
  if (night.window.kind === 'none' || !night.moon) return null
  const bar = el('span', 'presence')
  const start = night.window.start.getTime()
  const span = night.window.end.getTime() - start
  for (const i of night.moon.intervals) {
    const seg = el('span', 'presence-moon')
    seg.style.left = `${((i.from.getTime() - start) / span) * 100}%`
    seg.style.width = `${((i.to.getTime() - i.from.getTime()) / span) * 100}%`
    bar.append(seg)
  }
  return bar
}

function presenceText(night: NightInfo): string[] {
  if (night.window.kind === 'none' || !night.moon) {
    return ['Pas de nuit noire : la présence de la Lune n’est pas évaluée.']
  }
  const m = night.moon
  if (m.state === 'absent') return ['Lune couchée toute la nuit.']
  if (m.state === 'present') return ['Lune levée toute la nuit.']
  const lines = m.intervals.map(
    (i) => `Lune levée de ${formatParisTime(i.from)} à ${formatParisTime(i.to)}.`
  )
  const events = [
    ...m.rises.map((t) => ({ t, label: 'lever' })),
    ...m.sets.map((t) => ({ t, label: 'coucher' }))
  ].sort((a, b) => a.t.getTime() - b.t.getTime())
  if (events.length > 0) {
    lines.push(events.map((e) => `${e.label} ${formatParisTime(e.t)}`).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.')
  }
  return lines
}

/** Rang de la nuit à partir de ce soir (0), négatif pour une nuit passée. */
function nightIndex(day: CalendarDay, today: CalendarDay): number {
  return Math.round((Date.UTC(day.year, day.month - 1, day.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86_400_000)
}

/**
 * Couverture nuageuse heure par heure sur la nuit : une barre par heure, d'autant plus haute et plus
 * claire que le ciel est couvert, sur une échelle de 0 à 100 % ; heures repères dessous.
 */
function cloudStrip(w: NightWeather): HTMLElement {
  const box = el('div', 'wx-strip-box')
  box.append(el('p', 'wx-strip-title', 'Couverture nuageuse'))
  const chart = el('div', 'wx-chart')
  const axis = el('div', 'wx-axis')
  const strip = el('div', 'wx-strip')
  for (const level of [100, 50, 0]) {
    const label = el('span', 'wx-axis-label', `${level} %`)
    label.style.bottom = `${level}%`
    axis.append(label)
    const line = el('span', 'wx-grid')
    line.style.bottom = `${level}%`
    strip.append(line)
  }
  const ticks = el('div', 'wx-ticks')
  w.hours.forEach((h, i) => {
    const col = el('span', 'wx-hour')
    const bar = el('span', 'wx-bar')
    bar.style.height = `${h.cloud}%`
    bar.style.setProperty('--c', String(h.cloud / 100))
    col.append(bar)
    const hour = formatParisTime(new Date(h.time))
    col.title = `${hour} : nuages ${Math.round(h.cloud)} %`
    strip.append(col)
    // Une heure sur deux : « 20h », « 22h »…
    ticks.append(el('span', 'wx-tick', i % 2 === 0 ? `${Number(hour.slice(0, 2))}h` : ''))
  })
  chart.append(axis, strip)
  box.append(chart, ticks)
  return box
}

export function setupCalendar(
  elements: CalendarElements,
  initialPlace: Place,
  onOpenSky: (night: CalendarDay) => void
): MoonCalendar {
  const today = parisDayOf(new Date())
  let place = initialPlace
  let view = { year: today.year, month: today.month }
  let selected: CalendarDay = today
  let nights: NightInfo[] = []
  let phases: MoonPhaseEvent[] = []
  const phaseOn = (day: CalendarDay) => phases.find((p) => sameDay(p.day, day))

  function compute(): void {
    nights = computeMonth(view.year, view.month, place.lat, place.lon)
    phases = moonPhasesInMonth(view.year, view.month)
  }

  // --- Météo des 10 prochaines nuits (Open-Meteo), chargée pour le lieu de calcul ---
  let forecast: HourlyForecast | null = null
  let weatherState: 'loading' | 'ok' | 'error' = 'loading'
  let weatherRequest = 0
  function loadWeather(): void {
    const request = ++weatherRequest
    forecast = null
    weatherState = 'loading'
    loadForecast(place.lat, place.lon).then(
      (f) => {
        if (request !== weatherRequest) return
        forecast = f
        weatherState = 'ok'
        render()
      },
      () => {
        if (request !== weatherRequest) return
        weatherState = 'error'
        render()
      }
    )
  }
  /** Météo de la nuit si elle fait partie des 10 prochaines et que les prévisions sont là. */
  function weatherOf(night: NightInfo): NightWeather | null {
    const i = nightIndex(night.day, today)
    if (!forecast || i < 0 || i >= FORECAST_NIGHTS || night.window.kind === 'none') return null
    return summarizeNight(forecast, night.window.start, night.window.end)
  }

  function renderDetail(): void {
    const night = nights.find((n) => sameDay(n.day, selected))
    const d = elements.detail
    d.replaceChildren()
    if (!night) {
      d.append(el('p', 'detail-empty', 'Choisissez une nuit dans le calendrier.'))
      return
    }
    d.append(el('h3', 'detail-title', nightTitle(night.day)))

    const phase = phaseOn(night.day)
    if (phase) {
      d.append(
        el('p', 'detail-line', `${PHASE_EMOJI[phase.quarter]} ${PHASE_NAMES[phase.quarter]} à ${formatParisTime(phase.time)}`)
      )
    }

    const w = night.window
    d.append(
      el(
        'p',
        'detail-line',
        w.kind === 'none'
          ? 'Pas de nuit noire : le Soleil ne descend pas sous −12°.'
          : `${WINDOW_LABELS[w.kind]} : ${formatParisTime(w.start)} → ${formatParisTime(w.end)}`
      )
    )

    const illum = el('p', 'detail-line')
    const swatch = el('span', `swatch tranche-${night.tranche}`)
    illum.append(
      swatch,
      document.createTextNode(
        ` Lune éclairée à ${Math.round(night.illumination * 100)} % (tranche ${TRANCHE_LABELS[night.tranche]})`
      )
    )
    d.append(illum)

    for (const line of presenceText(night)) d.append(el('p', 'detail-line', line))

    const idx = nightIndex(night.day, today)
    if (idx >= 0 && idx < FORECAST_NIGHTS) {
      d.append(el('h4', 'detail-subtitle', 'Météo de la nuit'))
      const w = weatherOf(night)
      if (w) {
        for (const line of weatherLines(w)) d.append(el('p', 'detail-line', line))
        d.append(cloudStrip(w))
        if (idx >= UNCERTAIN_FROM_NIGHT) d.append(el('p', 'detail-hint', 'Prévision à plus de 5 jours : peu fiable.'))
      } else {
        const msg =
          weatherState === 'loading'
            ? 'Chargement des prévisions…'
            : weatherState === 'error'
              ? 'Météo indisponible (pas de connexion ou service injoignable).'
              : 'Pas de prévision pour cette nuit.'
        d.append(el('p', 'detail-line', msg))
      }
    }

    const open = el('button', 'detail-action', 'Voir le ciel cette nuit depuis le lieu de calcul')
    open.type = 'button'
    open.addEventListener('click', () => onOpenSky(night.day))
    d.append(open)
    d.append(el('p', 'detail-hint', 'Ou double-cliquez sur la carte pour voir le ciel depuis un autre point.'))
  }

  function render(): void {
    elements.title.textContent = `${monthName(view.month)} ${view.year}`
    const grid = elements.grid
    grid.replaceChildren(...WEEKDAYS.map((w) => el('span', 'weekday', w)))

    const offset = weekdayMondayFirst({ year: view.year, month: view.month, day: 1 })
    for (let i = 0; i < offset; i++) grid.append(el('span', 'day-blank'))

    for (const night of nights) {
      const btn = el('button', `day tranche-${night.tranche}`)
      btn.type = 'button'
      if (sameDay(night.day, today)) btn.classList.add('is-today')
      if (nightIndex(night.day, today) < 0) btn.classList.add('is-past')
      if (sameDay(night.day, selected)) btn.classList.add('is-selected')
      btn.setAttribute('aria-label', `${nightTitle(night.day)}, Lune éclairée à ${Math.round(night.illumination * 100)} %`)
      btn.append(el('span', 'day-num', String(night.day.day)))
      const phase = phaseOn(night.day)
      if (phase) {
        const icon = el('span', 'day-phase', PHASE_EMOJI[phase.quarter])
        icon.title = `${PHASE_NAMES[phase.quarter]} à ${formatParisTime(phase.time)}`
        btn.append(icon)
        btn.classList.add('has-phase')
      }
      if (night.window.kind === 'nautical') {
        const badge = el('span', 'day-badge', 'N')
        badge.title = 'Nuit nautique : nuit astronomique absente ou de moins d’1 h'
        btn.append(badge)
      }
      const bar = presenceBar(night)
      if (bar) btn.append(bar)
      const w = weatherOf(night)
      if (w) {
        const icon = el('span', 'day-wx', weatherIcon(w))
        const uncertain = nightIndex(night.day, today) >= UNCERTAIN_FROM_NIGHT
        if (uncertain) icon.classList.add('uncertain')
        icon.title = weatherSummary(w) + (uncertain ? ' (prévision peu fiable)' : '')
        btn.append(icon)
        btn.setAttribute('aria-label', `${btn.getAttribute('aria-label')}, ${weatherSummary(w)}`)
      }
      btn.addEventListener('click', () => {
        selected = night.day
        render()
      })
      grid.append(btn)
    }
    renderDetail()
  }

  function goToMonth(delta: number): void {
    const d = new Date(Date.UTC(view.year, view.month - 1 + delta, 1))
    view = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }
    compute()
    render()
  }

  elements.prev.addEventListener('click', () => goToMonth(-1))
  elements.next.addEventListener('click', () => goToMonth(1))
  elements.today.addEventListener('click', () => {
    view = { year: today.year, month: today.month }
    selected = today
    compute()
    render()
  })

  compute()
  render()
  loadWeather()

  return {
    setPlace(p) {
      place = p
      compute()
      loadWeather()
      render()
    },
    selectedNight: () => selected
  }
}
