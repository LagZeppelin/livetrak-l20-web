import { useEffect, useState } from 'react'
import { MONITOR_MIXES, type MonitorMixId } from '@/lib/mixer'
import { phoneParam } from '@/lib/utils'
import { useMixerStore } from '@/state/mixerStore'
import keepAwake from './assets/keep-awake.mp4?inline'
import { ChannelDetail } from './screens/ChannelDetail'
import { MasterDetail } from './screens/MasterDetail'
import { Console, FxReturns, MasterStrip, MonitorPanel, STRIP_W } from './screens/Console'
import { Phone, PhoneEntry } from './screens/Phone'
import { shownBySelect, SLOT_COUNT, slotChannel, slotOf, type View } from './mixView'
import { Overview, Shell } from './screens/Shell'

// ?phone (or a phone-sized screen) = a musician's phone (joins, picks a mix); ?phone=C skips that for testing
const phone = phoneParam()
const phoneMix = phone?.toUpperCase() as MonitorMixId

export default function App() {
  const connect = useMixerStore((s) => s.connect)
  const source = useMixerStore((s) => s.source)
  useEffect(() => {
    // Bluetooth may only start from a click, so the real mixer connects via the status pill
    if (source !== 'l20') void connect().catch(() => {})
  }, [connect, source])
  useEffect(() => {
    // keep the screen awake while the mixer is open; the lock drops when the tab hides, so take it again
    let lock: WakeLockSentinel | undefined
    // iOS ignores the wake lock in apps started from the home screen (before iOS 18.4) but stays awake while a video
    // plays; inlined as a data URL because iOS won't play video from a server without range requests (the Pi's)
    const video = Object.assign(document.createElement('video'), {
      src: keepAwake,
      muted: true,
      loop: true,
      playsInline: true,
    })
    const take = () => {
      if (document.visibilityState !== 'visible') return
      if (video.paused) video.play().catch(() => {}) // may need a tap first: pointerdown below tries again
      if (lock && !lock.released) return
      navigator.wakeLock
        ?.request('screen')
        .then((l) => (lock = l))
        .catch(() => {}) // unsupported or refused (e.g. low battery): the screen just locks as usual
    }
    take()
    document.addEventListener('visibilitychange', take)
    // some Safari versions only grant it after a tap
    document.addEventListener('pointerdown', take)
    return () => {
      document.removeEventListener('visibilitychange', take)
      document.removeEventListener('pointerdown', take)
      void lock?.release()
      video.pause()
    }
  }, [])
  if (MONITOR_MIXES.includes(phoneMix)) return <Phone mix={phoneMix} />
  return phone === null ? <Ipad /> : <PhoneEntry />
}

function Ipad() {
  const [mix, setMix] = useState<View>('main')
  const [detail, setDetail] = useState<number | 'master' | null>(null)
  const [visible, setVisible] = useState<[number, number]>([1, 8])
  const [onlySelected, setOnlySelected] = useState(false)
  const channels = useMixerStore((s) => s.mixer.channels)
  const slots = Array.from({ length: SLOT_COUNT }, (_, i) => i + 1).filter(
    (slot) => !onlySelected || shownBySelect(channels, channels[slotChannel(slot) - 1]),
  )
  const detailPos = typeof detail === 'number' ? slots.indexOf(slotOf(detail)) + 1 : 0

  const scrollTo = (ch: number) =>
    document.getElementById(`strip-${ch}`)?.scrollIntoView({ inline: 'start', block: 'nearest' })

  return (
    <Shell
      onlySelected={onlySelected}
      onOnlySelected={setOnlySelected}
      screen={detail === 'master' ? 'master' : mix}
      onScreen={(s) => {
        if (s === 'master') return setDetail('master')
        setMix(s)
        setDetail(null)
      }}
      aside={
        mix === 'main' || detail === 'master' ? (
          <>
            <FxReturns />
            <MasterStrip onOpenEq={() => setDetail('master')} />
          </>
        ) : (
          <MonitorPanel mix={mix} />
        )
      }
      overview={
        <Overview
          slots={slots}
          highlight={typeof detail === 'number' ? [detailPos, detailPos] : visible}
          onOpen={(slot) => setDetail(slotChannel(slot))}
          onScroll={(dx) => document.getElementById('strips')?.scrollBy({ left: dx * STRIP_W })}
        />
      }
    >
      {detail === 'master' ? (
        <MasterDetail onBack={() => setDetail(null)} />
      ) : detail ? (
        <ChannelDetail
          ch={detail}
          onBack={() => {
            setDetail(null)
            requestAnimationFrame(() => scrollTo(detail))
          }}
        />
      ) : (
        <Console mix={mix} onOpen={setDetail} onVisible={setVisible} onlySelected={onlySelected} />
      )}
    </Shell>
  )
}
