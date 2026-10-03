<template>
  <div class="min-h-screen pb-16">
    <!-- Top Navigation Bar -->
    <header class="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-xl">
      <div class="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
        <div class="flex items-center gap-3">
          <div class="grid h-10 w-10 place-items-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="m21 2-2 2m-6 6 7-7"/>
              <path d="m15.5 8.5 3 3L7 23l-4-1 1-4Z"/>
              <circle cx="7.5" cy="15.5" r=".5" fill="currentColor"/>
            </svg>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h1 class="text-base font-bold text-white tracking-tight">Cookie Validator</h1>
              <span class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                License Control
              </span>
            </div>
            <p class="text-xs text-slate-400">Hardware-Locked Access Manager</p>
          </div>
        </div>

        <div class="flex items-center gap-3">
          <!-- DB status pill -->
          <div
            class="hidden items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium sm:flex"
            :class="isMemoryDb ? 'border-amber-500/30 bg-amber-500/10 text-amber-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'"
            :title="isMemoryDb ? 'Running in temporary memory. Connect Neon PostgreSQL in Vercel settings.' : 'Connected to PostgreSQL'"
          >
            <span class="h-2 w-2 rounded-full" :class="isMemoryDb ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'" />
            <span>{{ isMemoryDb ? 'Memory Test Mode' : 'PostgreSQL Live' }}</span>
          </div>

          <!-- Refresh button -->
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white transition-all cursor-pointer"
            :disabled="loading"
            @click="fetchKeys"
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
              <path d="M21 3v5h-5"/>
              <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
              <path d="M8 16H3v5"/>
            </svg>
            <span>Refresh</span>
          </button>

          <!-- Logout button -->
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 transition-all cursor-pointer"
            @click="handleLogout"
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" x2="9" y1="12" y2="12"/>
            </svg>
            <span>Logout</span>
          </button>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      <!-- 4 Stat Metric Cards -->
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <!-- Total -->
        <div class="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-sm backdrop-blur-sm">
          <p class="text-xs font-medium uppercase tracking-wider text-slate-400">Total Keys</p>
          <p class="mt-2 text-3xl font-extrabold text-white tracking-tight">{{ stats.total }}</p>
          <p class="mt-1 text-[11px] text-slate-500">Issued licenses</p>
        </div>

        <!-- Active -->
        <div class="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 shadow-sm backdrop-blur-sm">
          <p class="text-xs font-medium uppercase tracking-wider text-emerald-400">Active Licenses</p>
          <p class="mt-2 text-3xl font-extrabold text-emerald-300 tracking-tight">{{ stats.active }}</p>
          <p class="mt-1 text-[11px] text-emerald-500/80">Authorized & in service</p>
        </div>

        <!-- Bound Devices -->
        <div class="rounded-2xl border border-cyan-500/20 bg-cyan-500/5 p-4 shadow-sm backdrop-blur-sm">
          <p class="text-xs font-medium uppercase tracking-wider text-cyan-400">Bound PCs (HWID)</p>
          <p class="mt-2 text-3xl font-extrabold text-cyan-300 tracking-tight">{{ stats.bound }}</p>
          <p class="mt-1 text-[11px] text-cyan-500/80">Locked computers</p>
        </div>

        <!-- Expired / Revoked -->
        <div class="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-4 shadow-sm backdrop-blur-sm">
          <p class="text-xs font-medium uppercase tracking-wider text-rose-400">Expired / Revoked</p>
          <p class="mt-2 text-3xl font-extrabold text-rose-300 tracking-tight">{{ stats.expired + stats.revoked }}</p>
          <p class="mt-1 text-[11px] text-rose-500/80">{{ stats.expired }} expired · {{ stats.revoked }} disabled</p>
        </div>
      </div>

      <!-- Action Bar: Search, Filters, Generate Button -->
      <div class="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <!-- Search -->
        <div class="relative flex-1 sm:max-w-md">
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-500">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/>
              <path d="m21 21-4.3-4.3"/>
            </svg>
          </div>
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Search by key, client name, HWID, notes..."
            class="w-full rounded-xl border border-slate-800 bg-slate-900/80 pl-10 pr-4 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all"
            @input="debounceSearch"
          />
        </div>

        <!-- Right Side: Filter Pills + Generate Button -->
        <div class="flex items-center gap-3">
          <div class="inline-flex rounded-xl border border-slate-800 bg-slate-900/60 p-1 text-xs">
            <button
              v-for="f in ['all', 'active', 'bound', 'expired'] as const"
              :key="f"
              class="rounded-lg px-3 py-1 font-semibold capitalize transition-all cursor-pointer"
              :class="currentFilter === f ? 'bg-slate-800 text-white shadow-xs' : 'text-slate-400 hover:text-slate-200'"
              @click="currentFilter = f"
            >
              {{ f }}
            </button>
          </div>

          <button
            type="button"
            class="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 active:scale-95 transition-all cursor-pointer shadow-lg shadow-emerald-500/20"
            @click="showCreateModal = true"
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="12" y1="5" x2="12" y2="19"/>
              <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            <span>Generate Key</span>
          </button>
        </div>
      </div>

      <!-- Keys Table -->
      <div class="mt-4 overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-xl backdrop-blur-sm">
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="border-b border-slate-800/80 bg-slate-950/60 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <tr>
                <th class="px-5 py-3.5">License Key</th>
                <th class="px-5 py-3.5">Client / Owner</th>
                <th class="px-5 py-3.5">Locked Computer (HWID)</th>
                <th class="px-5 py-3.5">Duration & Expiry</th>
                <th class="px-5 py-3.5 text-center">Status</th>
                <th class="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/60">
              <!-- Loading state -->
              <tr v-if="loading && keys.length === 0">
                <td colspan="6" class="px-5 py-12 text-center text-slate-400">
                  <div class="inline-flex items-center gap-2">
                    <div class="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-emerald-400" />
                    <span>Loading license records...</span>
                  </div>
                </td>
              </tr>

              <!-- Empty state -->
              <tr v-else-if="filteredKeys.length === 0">
                <td colspan="6" class="px-5 py-16 text-center">
                  <div class="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-800/80 text-slate-400">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <rect width="18" height="11" x="3" y="11" rx="2" ry="2"/>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                  </div>
                  <h3 class="mt-3 text-sm font-bold text-white">No license keys found</h3>
                  <p class="mt-1 text-xs text-slate-400">
                    {{ searchQuery ? 'Try adjusting your search criteria.' : 'Click "Generate Key" above to issue your first license.' }}
                  </p>
                </td>
              </tr>

              <!-- Rows -->
              <tr
                v-for="k in filteredKeys"
                :key="k.id"
                class="hover:bg-slate-800/30 transition-colors group"
              >
                <!-- Key Code -->
                <td class="px-5 py-4 font-mono font-bold text-white whitespace-nowrap">
                  <div class="flex items-center gap-2">
                    <span class="tracking-wide text-emerald-400">{{ k.key_code }}</span>
                    <button
                      type="button"
                      class="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200 transition-colors cursor-pointer"
                      title="Copy Key"
                      @click="copyToClipboard(k.key_code)"
                    >
                      <svg v-if="copiedKey === k.key_code" xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                      <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
                        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
                      </svg>
                    </button>
                  </div>
                </td>

                <!-- Client -->
                <td class="px-5 py-4">
                  <div class="font-semibold text-white">{{ k.client_name }}</div>
                  <div v-if="k.notes" class="mt-0.5 text-[11px] text-slate-400 max-w-xs truncate" :title="k.notes">
                    {{ k.notes }}
                  </div>
                </td>

                <!-- Bound Device HWID -->
                <td class="px-5 py-4">
                  <div v-if="k.bound_hwids && k.bound_hwids.length > 0" class="flex flex-col gap-1.5">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span
                        v-for="hwid in k.bound_hwids"
                        :key="hwid"
                        class="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-cyan-300"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                          <rect width="20" height="14" x="2" y="3" rx="2"/>
                          <line x1="8" y1="21" x2="16" y2="21"/>
                          <line x1="12" y1="17" x2="12" y2="21"/>
                        </svg>
                        <span>{{ hwid }}</span>
                      </span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-[10px] text-slate-500">
                        {{ k.bound_hwids.length }} / {{ k.max_devices }} PC{{ k.max_devices > 1 ? 's' : '' }} bound
                      </span>
                      <button
                        type="button"
                        class="text-[10px] font-bold text-amber-400 hover:text-amber-300 hover:underline cursor-pointer"
                        title="Unbind hardware ID to allow client to activate on a new computer"
                        @click="resetHwid(k)"
                      >
                        Reset Device
                      </button>
                    </div>
                  </div>
                  <div v-else class="flex items-center gap-1.5 text-slate-500">
                    <span class="inline-block h-1.5 w-1.5 rounded-full bg-slate-600" />
                    <span>Unbound (Awaiting 1st PC)</span>
                  </div>
                </td>

                <!-- Duration & Expiry -->
                <td class="px-5 py-4 whitespace-nowrap">
                  <div class="flex items-center gap-2">
                    <span class="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-300">
                      {{ k.plan_duration }}
                    </span>
                    <span
                      class="text-[11px] font-medium"
                      :class="getExpiryClass(k)"
                    >
                      {{ getExpiryText(k) }}
                    </span>
                  </div>
                  <div v-if="k.first_activated_at" class="mt-1 text-[10px] text-slate-500">
                    Activated: {{ formatDate(k.first_activated_at) }}
                  </div>
                  <div v-else class="mt-1 text-[10px] text-slate-500">
                    Not yet activated
                  </div>
                </td>

                <!-- Status Switch -->
                <td class="px-5 py-4 text-center">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer"
                    :class="k.is_active ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20' : 'border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'"
                    :title="k.is_active ? 'Click to disable/revoke this key' : 'Click to re-activate this key'"
                    @click="toggleKeyStatus(k)"
                  >
                    <span class="h-1.5 w-1.5 rounded-full" :class="k.is_active ? 'bg-emerald-400' : 'bg-rose-400'" />
                    <span>{{ k.is_active ? 'Active' : 'Revoked' }}</span>
                  </button>
                </td>

                <!-- Actions -->
                <td class="px-5 py-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    class="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400 transition-colors cursor-pointer"
                    title="Delete Key"
                    @click="confirmDeleteKey(k)"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <polyline points="3 6 5 6 21 6"/>
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </main>

    <!-- Modal: Generate License Key -->
    <div v-if="showCreateModal" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
      <div class="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 pb-4">
          <div class="flex items-center gap-2.5">
            <div class="grid h-8 w-8 place-items-center rounded-lg bg-emerald-500/10 text-emerald-400">
              <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"/>
                <line x1="5" y1="12" x2="19" y2="12"/>
              </svg>
            </div>
            <h2 class="text-base font-bold text-white">Generate New License Key</h2>
          </div>
          <button
            type="button"
            class="text-slate-500 hover:text-slate-300 cursor-pointer"
            @click="showCreateModal = false"
          >
            ✕
          </button>
        </div>

        <form class="mt-5 space-y-4" @submit.prevent="handleCreateKey">
          <!-- Client Name -->
          <div>
            <label class="block text-xs font-semibold text-slate-300">Client / Customer Name <span class="text-emerald-400">*</span></label>
            <input
              v-model="newKeyForm.clientName"
              type="text"
              placeholder="e.g. John Doe (VIP Telegram)"
              required
              class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <!-- Plan Duration -->
          <div>
            <label class="block text-xs font-semibold text-slate-300">Plan Duration</label>
            <div class="mt-2 grid grid-cols-3 gap-2">
              <button
                v-for="d in planOptions"
                :key="d.value"
                type="button"
                class="rounded-xl border px-3 py-2 text-center text-xs font-bold transition-all cursor-pointer"
                :class="newKeyForm.planDuration === d.value ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300 shadow-sm' : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'"
                @click="newKeyForm.planDuration = d.value"
              >
                {{ d.label }}
              </button>
            </div>
          </div>

          <!-- Max Devices & Prefix -->
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-semibold text-slate-300">Allowed Devices (PCs)</label>
              <input
                v-model.number="newKeyForm.maxDevices"
                type="number"
                min="1"
                max="10"
                class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <span class="mt-1 text-[10px] text-slate-500">Default 1 PC per key</span>
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-300">Key Prefix</label>
              <input
                v-model="newKeyForm.customPrefix"
                type="text"
                placeholder="CK-PRO"
                class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white uppercase focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
              />
              <span class="mt-1 text-[10px] text-slate-500">e.g. CK-PRO, CK-VIP</span>
            </div>
          </div>

          <!-- Notes -->
          <div>
            <label class="block text-xs font-semibold text-slate-300">Internal Notes / Payment Memo</label>
            <input
              v-model="newKeyForm.notes"
              type="text"
              placeholder="e.g. Paid via USDT, ref #98214"
              class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <!-- Footer Buttons -->
          <div class="mt-6 flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              @click="showCreateModal = false"
            >
              Cancel
            </button>
            <button
              type="submit"
              :disabled="creatingKey"
              class="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer shadow-lg shadow-emerald-500/20"
            >
              <div v-if="creatingKey" class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
              <span>{{ creatingKey ? 'Generating...' : 'Issue License Key' }}</span>
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal: Key Created Success -->
    <div v-if="createdKeyResult" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150">
      <div class="w-full max-w-md rounded-2xl border border-emerald-500/30 bg-slate-900 p-6 shadow-2xl text-center">
        <div class="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-400">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
        </div>

        <h3 class="mt-3 text-lg font-bold text-white">License Key Generated!</h3>
        <p class="mt-1 text-xs text-slate-400">
          Issued to <strong class="text-white">{{ createdKeyResult.client_name }}</strong> ({{ createdKeyResult.plan_duration }})
        </p>

        <!-- Big Key Display -->
        <div class="mt-5 rounded-xl border border-emerald-500/40 bg-slate-950 p-4 font-mono text-base font-extrabold text-emerald-400 tracking-wider">
          {{ createdKeyResult.key_code }}
        </div>

        <button
          type="button"
          class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 active:scale-[0.98] transition-all cursor-pointer shadow-lg shadow-emerald-500/20"
          @click="copyToClipboard(createdKeyResult.key_code)"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
          </svg>
          <span>{{ copiedKey === createdKeyResult.key_code ? 'Copied to Clipboard!' : 'Copy License Key' }}</span>
        </button>

        <button
          type="button"
          class="mt-3 w-full rounded-xl border border-slate-800 py-2.5 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
          @click="createdKeyResult = null"
        >
          Close
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface LicenseKeyItem {
  id: number
  key_code: string
  client_name: string
  plan_duration: string
  max_devices: number
  bound_hwids: string[]
  is_active: boolean
  notes: string | null
  created_at: string
  first_activated_at: string | null
  expires_at: string | null
}

const keys = ref<LicenseKeyItem[]>([])
const stats = ref({ total: 0, active: 0, bound: 0, expired: 0, revoked: 0 })
const loading = ref(false)
const isMemoryDb = ref(false)
const searchQuery = ref('')
const currentFilter = ref<'all' | 'active' | 'bound' | 'expired'>('all')

const showCreateModal = ref(false)
const creatingKey = ref(false)
const createdKeyResult = ref<LicenseKeyItem | null>(null)
const copiedKey = ref<string | null>(null)

const planOptions = [
  { label: '7 Days', value: '7d' },
  { label: '30 Days', value: '30d' },
  { label: '90 Days', value: '90d' },
  { label: '180 Days', value: '180d' },
  { label: '1 Year', value: '1y' },
  { label: 'Lifetime', value: 'lifetime' },
]

const newKeyForm = ref({
  clientName: '',
  planDuration: '30d',
  maxDevices: 1,
  customPrefix: 'CK-PRO',
  notes: '',
})

async function fetchKeys() {
  loading.value = true
  try {
    const res = await $fetch<{ keys: LicenseKeyItem[]; stats: any }>('/api/admin/keys', {
      query: { search: searchQuery.value },
    })
    keys.value = res.keys || []
    stats.value = res.stats || { total: 0, active: 0, bound: 0, expired: 0, revoked: 0 }
  } catch (err: any) {
    if (err?.statusCode === 401) {
      await navigateTo('/login')
    }
  } finally {
    loading.value = false
  }
}

let searchTimer: any = null
function debounceSearch() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    fetchKeys()
  }, 250)
}

const filteredKeys = computed(() => {
  const now = new Date()
  if (currentFilter.value === 'active') {
    return keys.value.filter((k) => k.is_active && (!k.expires_at || new Date(k.expires_at) > now))
  }
  if (currentFilter.value === 'bound') {
    return keys.value.filter((k) => k.bound_hwids && k.bound_hwids.length > 0)
  }
  if (currentFilter.value === 'expired') {
    return keys.value.filter((k) => !k.is_active || (k.expires_at && new Date(k.expires_at) <= now))
  }
  return keys.value
})

async function handleCreateKey() {
  creatingKey.value = true
  try {
    const res = await $fetch<{ success: boolean; key: LicenseKeyItem }>('/api/admin/keys', {
      method: 'POST',
      body: newKeyForm.value,
    })
    showCreateModal.value = false
    createdKeyResult.value = res.key
    newKeyForm.value = {
      clientName: '',
      planDuration: '30d',
      maxDevices: 1,
      customPrefix: 'CK-PRO',
      notes: '',
    }
    await fetchKeys()
  } catch (err: any) {
    alert(err?.data?.statusMessage || 'Failed to generate key')
  } finally {
    creatingKey.value = false
  }
}

async function toggleKeyStatus(k: LicenseKeyItem) {
  try {
    const res = await $fetch<{ success: boolean; key: LicenseKeyItem }>(`/api/admin/keys/${k.id}/toggle`, {
      method: 'POST',
    })
    k.is_active = res.key.is_active
    await fetchKeys()
  } catch (err: any) {
    alert(err?.data?.statusMessage || 'Failed to toggle status')
  }
}

async function resetHwid(k: LicenseKeyItem) {
  if (!confirm(`Are you sure you want to reset the bound hardware ID for ${k.client_name}? This allows the user to bind a new computer.`)) {
    return
  }
  try {
    const res = await $fetch<{ success: boolean; key: LicenseKeyItem }>(`/api/admin/keys/${k.id}/reset-hwid`, {
      method: 'POST',
    })
    k.bound_hwids = res.key.bound_hwids
    await fetchKeys()
  } catch (err: any) {
    alert(err?.data?.statusMessage || 'Failed to reset device')
  }
}

async function confirmDeleteKey(k: LicenseKeyItem) {
  if (!confirm(`Permanently delete license key ${k.key_code} for ${k.client_name}? This cannot be undone.`)) {
    return
  }
  try {
    await $fetch(`/api/admin/keys/${k.id}`, { method: 'DELETE' })
    await fetchKeys()
  } catch (err: any) {
    alert(err?.data?.statusMessage || 'Failed to delete key')
  }
}

function copyToClipboard(text: string) {
  navigator.clipboard.writeText(text)
  copiedKey.value = text
  setTimeout(() => {
    if (copiedKey.value === text) copiedKey.value = null
  }, 2000)
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return iso
  }
}

function getExpiryText(k: LicenseKeyItem): string {
  if (!k.expires_at) return 'Lifetime Access'
  const exp = new Date(k.expires_at)
  const diffMs = exp.getTime() - Date.now()
  if (diffMs <= 0) return 'Expired'
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  if (days === 0) return 'Expires Today'
  return `${days} day${days > 1 ? 's' : ''} left`
}

function getExpiryClass(k: LicenseKeyItem): string {
  if (!k.expires_at) return 'text-emerald-400 font-semibold'
  const exp = new Date(k.expires_at)
  const diffMs = exp.getTime() - Date.now()
  if (diffMs <= 0) return 'text-rose-400 font-bold'
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  if (days < 5) return 'text-amber-400 font-bold'
  return 'text-slate-300'
}

async function handleLogout() {
  await $fetch('/api/admin/logout', { method: 'POST' })
  await navigateTo('/login')
}

onMounted(async () => {
  try {
    const me = await $fetch<{ authenticated: boolean; isMemoryDb: boolean }>('/api/admin/me')
    if (!me.authenticated) {
      await navigateTo('/login')
      return
    }
    isMemoryDb.value = me.isMemoryDb
    await fetchKeys()
  } catch {
    await navigateTo('/login')
  }
})
</script>
