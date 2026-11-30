import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  applyCommand,
  createMixer,
  partnerCommand,
  type Mixer,
  type MixerCommand,
} from '@/lib/mixer'
import {
  applyProfileCommand,
  profileCommands,
  type Profile,
  type ProfileCommand,
} from '@/lib/profile'
import { randomId } from '@/lib/utils'
import type { ConnectionStatus } from '@/transport/types'
import { hub, source, transport } from './connection'

interface MixerState {
  /** 'demo' = built-in fake mixer, 'l20' = real L-20 over Bluetooth (needs a click to connect), 'hub' = via the Raspberry Pi. */
  source: typeof source
  status: ConnectionStatus
  mixer: Mixer
  /** Latest meter levels (dBFS), channels 1–20, main L/R, FX1 L/R, FX2 L/R. Kept apart from mixer so meters don't churn it. */
  meters: number[]
  /** Channels this device shows in "Ausgewählt" (phone view). Local only, never sent to the mixer. */
  visibleChannels: number[]
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  /** Applies a change locally and sends it to the mixer, mirroring it onto a stereo partner. */
  dispatch: (command: MixerCommand) => void
  toggleVisible: (ch: number) => void
  /** Saved mixer settings, newest last. On the Pi they live there (this browser keeps a copy); otherwise only in this browser. */
  profiles: Profile[]
  /** Profile offered after connecting to the L-20, or null. */
  defaultProfileId: string | null
  /** Saves the current mixer as a new profile, or over `id` if given. */
  saveProfile: (name: string, id?: string) => void
  renameProfile: (id: string, name: string) => void
  deleteProfile: (id: string) => void
  setDefaultProfile: (id: string | null) => void
  /** Sends every setting of the profile to the mixer. */
  loadProfile: (id: string) => void
}

/** Via the Pi every profile change goes there and comes back to every iPad; without it, it stays in this browser. */
function changeProfiles(cmd: ProfileCommand) {
  if (hub) hub.sendProfile(cmd)
  else useMixerStore.setState((s) => applyProfileCommand(s, cmd))
}

export const useMixerStore = create<MixerState>()(
  persist(
    (set, get) => ({
      source,
      status: 'disconnected',
      mixer: createMixer(),
      meters: [],
      visibleChannels: [],
      connect: async () => {
        set({ status: 'connecting' })
        try {
          await transport.connect()
          set({ status: 'connected' })
        } catch (error) {
          set({ status: 'disconnected' })
          throw error
        }
      },
      disconnect: async () => {
        await transport.disconnect()
        set({ status: 'disconnected', meters: [] })
      },
      dispatch: (command) => {
        const partner = partnerCommand(get().mixer, command)
        for (const cmd of partner ? [command, partner] : [command]) {
          set((s) => ({ mixer: applyCommand(s.mixer, cmd) }))
          transport.send(cmd)
        }
      },
      toggleVisible: (ch) =>
        set((s) => ({
          visibleChannels: s.visibleChannels.includes(ch)
            ? s.visibleChannels.filter((c) => c !== ch)
            : [...s.visibleChannels, ch].sort((a, b) => a - b),
        })),
      profiles: [],
      defaultProfileId: null,
      saveProfile: (name, id) => {
        const profile: Profile = {
          id: id ?? randomId(),
          name,
          savedAt: new Date().toISOString(),
          mixer: get().mixer,
        }
        changeProfiles({ type: 'save', profile })
      },
      renameProfile: (id, name) => {
        const p = get().profiles.find((q) => q.id === id)
        if (p) changeProfiles({ type: 'save', profile: { ...p, name } })
      },
      deleteProfile: (id) => changeProfiles({ type: 'delete', id }),
      setDefaultProfile: (id) => changeProfiles({ type: 'default', id }),
      loadProfile: (id) => {
        const profile = get().profiles.find((p) => p.id === id)
        if (!profile) return
        // the profile already holds both sides of each stereo pair, so no partner mirroring here
        for (const cmd of profileCommands(get().mixer, profile.mixer)) {
          set((s) => ({ mixer: applyCommand(s.mixer, cmd) }))
          transport.send(cmd)
        }
      },
    }),
    // the phone's channel choice and the profiles survive a reload; live mixer state always comes from the mixer
    {
      name: 'l20-view',
      partialize: (s) => ({
        visibleChannels: s.visibleChannels,
        profiles: s.profiles,
        defaultProfileId: s.defaultProfileId,
      }),
    },
  ),
)

// Events from other devices (via the Pi) are applied as-is: the sender already linked them, and the Pi adds the
// partner for moves on the L-20 itself. Over direct Bluetooth this browser has to do that.
transport.onEvent((event) => {
  if (event.type === 'meters') useMixerStore.setState({ meters: event.levels })
  else if (event.type === 'snapshot') useMixerStore.setState({ mixer: event.mixer })
  else {
    const partner = source === 'l20' ? partnerCommand(useMixerStore.getState().mixer, event) : null
    for (const cmd of partner ? [event, partner] : [event])
      useMixerStore.setState((s) => ({ mixer: applyCommand(s.mixer, cmd) }))
    if (partner) transport.send(partner)
  }
})

hub?.onStatus((status) => useMixerStore.setState({ status }))

const MOVED = 'l20-profiles-on-pi'

// Profiles saved in this browser before they lived on the Pi (Nov 30) move there once. Until the Pi holds them all,
// this browser's copy is kept, so a dropped connection loses nothing; after that it only mirrors the Pi.
if (hub) {
  const pi = hub
  pi.onProfiles((list) => {
    if (!globalThis.localStorage?.getItem(MOVED)) {
      const { profiles, defaultProfileId } = useMixerStore.getState()
      const missing = profiles.filter((p) => !list.profiles.some((q) => q.id === p.id))
      if (missing.length) {
        for (const profile of missing) pi.sendProfile({ type: 'save', profile })
        if (defaultProfileId && !list.defaultProfileId)
          pi.sendProfile({ type: 'default', id: defaultProfileId })
        return // the Pi answers each save with the grown list
      }
      globalThis.localStorage?.setItem(MOVED, '1')
    }
    useMixerStore.setState(list)
  })
}
