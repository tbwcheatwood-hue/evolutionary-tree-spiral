import {
  getRandomChallengeTaxa,
  getTaxonChildren,
  getTaxonLineage,
  getTaxonMrca,
  listChallengeScores,
  saveChallengeScore,
} from "../services/tauriApi";
import type { ChallengeScore, TaxonRow } from "../types";

type ChallengeTab = "mrca" | "degrees";

export class ChallengeModeController {
  private modalEl: HTMLElement;
  private bodyEl: HTMLElement;
  private leaderboardEl: HTMLElement;
  private tabMrcaBtn: HTMLElement;
  private tabDegreesBtn: HTMLElement;

  private activeTab: ChallengeTab = "mrca";
  private onFlyToTaxon: (taxonName: string, taxonId?: number) => void;

  // MRCA Sniper state
  private mrcaScore = 0;
  private mrcaStreak = 0;
  private mrcaRound = 1;
  private mrcaA: TaxonRow | null = null;
  private mrcaB: TaxonRow | null = null;
  private mrcaTruth: { name: string; mya: number } | null = null;
  private mrcaRevealed = false;

  // 6 Degrees state
  private degStart: TaxonRow | null = null;
  private degTarget: TaxonRow | null = null;
  private degCurrent: TaxonRow | null = null;
  private degPath: TaxonRow[] = [];
  private degTargetLineageIds = new Set<number>();
  private degScore = 0;
  private degSteps = 0;
  private degSolved = false;

  constructor(opts: {
    modalEl: HTMLElement;
    closeBtn: HTMLElement;
    tabMrcaBtn: HTMLElement;
    tabDegreesBtn: HTMLElement;
    bodyEl: HTMLElement;
    leaderboardEl: HTMLElement;
    onFlyToTaxon: (taxonName: string, taxonId?: number) => void;
  }) {
    this.modalEl = opts.modalEl;
    this.bodyEl = opts.bodyEl;
    this.leaderboardEl = opts.leaderboardEl;
    this.tabMrcaBtn = opts.tabMrcaBtn;
    this.tabDegreesBtn = opts.tabDegreesBtn;
    this.onFlyToTaxon = opts.onFlyToTaxon;

    opts.closeBtn.addEventListener("click", () => this.close());
    this.tabMrcaBtn.addEventListener("click", () => {
      this.activeTab = "mrca";
      this.syncTabs();
      this.startMrcaRound();
    });
    this.tabDegreesBtn.addEventListener("click", () => {
      this.activeTab = "degrees";
      this.syncTabs();
      this.startDegreesRound();
    });
  }

  public async open(mode: ChallengeTab = "mrca"): Promise<void> {
    this.activeTab = mode;
    this.modalEl.classList.remove("hidden");
    this.syncTabs();
    await this.refreshLeaderboard();
    if (mode === "mrca") {
      await this.startMrcaRound();
    } else {
      await this.startDegreesRound();
    }
  }

  public close(): void {
    this.modalEl.classList.add("hidden");
  }

  private syncTabs(): void {
    this.tabMrcaBtn.classList.toggle("active", this.activeTab === "mrca");
    this.tabDegreesBtn.classList.toggle("active", this.activeTab === "degrees");
  }

  private async refreshLeaderboard(): Promise<void> {
    const scores = await listChallengeScores(10);
    this.renderLeaderboard(scores);
  }

  private renderLeaderboard(scores: ChallengeScore[]): void {
    if (scores.length === 0) {
      this.leaderboardEl.innerHTML =
        `<div class="muted-note">No saved runs yet. Complete a challenge round to post to SQLite leaderboard.</div>`;
      return;
    }
    this.leaderboardEl.innerHTML = scores
      .map(
        (s, i) => `
      <div class="leaderboard-row">
        <span>#${i + 1} · ${s.mode === "mrca_sniper" ? "MRCA Sniper" : "6 Degrees"}</span>
        <span><strong>${s.score} pts</strong> · streak ${s.streak}</span>
      </div>`
      )
      .join("");
  }

  private async startMrcaRound(): Promise<void> {
    this.mrcaRevealed = false;
    this.bodyEl.innerHTML = `<div class="muted-note">Sampling active SQLite taxonomy pack...</div>`;

    const candidates = await getRandomChallengeTaxa(16);
    if (candidates.length < 2) {
      this.bodyEl.innerHTML = `<div class="muted-note">Need at least 2 taxa in the active pack to run MRCA Sniper.</div>`;
      return;
    }

    // Find a distinct pair whose MRCA is informative (> 1 MYA)
    let chosenA = candidates[0];
    let chosenB = candidates[1];
    let truth: { name: string; mya: number } | null = null;

    for (let i = 0; i < Math.min(candidates.length - 1, 6); i++) {
      const a = candidates[i];
      const b = candidates[(i + 3) % candidates.length];
      if (a.id === b.id) continue;
      const mrcaRes = await getTaxonMrca(a.id, b.id);
      if (mrcaRes && mrcaRes.divergence_mya > 0) {
        chosenA = a;
        chosenB = b;
        truth = {
          name: mrcaRes.mrca.scientific_name,
          mya: mrcaRes.divergence_mya,
        };
        break;
      }
    }

    if (!truth) {
      const mrcaRes = await getTaxonMrca(chosenA.id, chosenB.id);
      truth = {
        name: mrcaRes?.mrca.scientific_name ?? "LUCA",
        mya: mrcaRes?.divergence_mya ?? 1200,
      };
    }

    this.mrcaA = chosenA;
    this.mrcaB = chosenB;
    this.mrcaTruth = truth;
    this.renderMrcaUi(250);
  }

  private renderMrcaUi(initialGuess: number): void {
    if (!this.mrcaA || !this.mrcaB || !this.mrcaTruth) return;
    this.bodyEl.innerHTML = `
      <div class="challenge-hud">
        <span>Round ${this.mrcaRound}</span>
        <span>Score: <strong>${this.mrcaScore}</strong></span>
        <span>Streak: <strong>${this.mrcaStreak}🔥</strong></span>
      </div>
      <div class="challenge-pair">
        <div class="challenge-card">
          <div class="rank-pill">${this.mrcaA.rank}</div>
          <strong>${this.mrcaA.scientific_name}</strong>
          <small>${this.mrcaA.common_name ?? ""}</small>
        </div>
        <div class="vs-badge">×</div>
        <div class="challenge-card">
          <div class="rank-pill">${this.mrcaB.rank}</div>
          <strong>${this.mrcaB.scientific_name}</strong>
          <small>${this.mrcaB.common_name ?? ""}</small>
        </div>
      </div>
      <div class="challenge-guess-box">
        <label for="mrcaGuessSlider">Estimated Most Recent Common Ancestor (MYA): <strong id="mrcaGuessVal">${initialGuess} MYA</strong></label>
        <input id="mrcaGuessSlider" type="range" min="1" max="3800" step="1" value="${initialGuess}" />
        <div class="challenge-presets">
          <button type="button" class="btn-tiny" data-mya="15">15M</button>
          <button type="button" class="btn-tiny" data-mya="66">66M (K-Pg)</button>
          <button type="button" class="btn-tiny" data-mya="252">252M (P-Tr)</button>
          <button type="button" class="btn-tiny" data-mya="540">540M (Cambrian)</button>
          <button type="button" class="btn-tiny" data-mya="1800">1,800M</button>
        </div>
        <div class="challenge-actions">
          <button type="button" id="mrcaSubmitBtn" class="btn-primary">Lock In Estimate</button>
          <button type="button" id="mrcaNextBtn" class="btn-secondary hidden">Next Pair →</button>
          <button type="button" id="mrcaSaveBtn" class="btn-secondary">Save Score & Reset</button>
        </div>
        <div id="mrcaFeedback" class="challenge-feedback"></div>
      </div>
    `;

    const slider = document.getElementById("mrcaGuessSlider") as HTMLInputElement;
    const valEl = document.getElementById("mrcaGuessVal")!;
    const submitBtn = document.getElementById("mrcaSubmitBtn") as HTMLButtonElement;
    const nextBtn = document.getElementById("mrcaNextBtn") as HTMLButtonElement;
    const saveBtn = document.getElementById("mrcaSaveBtn") as HTMLButtonElement;
    const feedbackEl = document.getElementById("mrcaFeedback")!;

    slider.addEventListener("input", () => {
      valEl.textContent = `${Number(slider.value).toLocaleString()} MYA`;
    });
    this.bodyEl.querySelectorAll<HTMLButtonElement>("[data-mya]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (this.mrcaRevealed) return;
        slider.value = btn.dataset.mya || "100";
        valEl.textContent = `${Number(slider.value).toLocaleString()} MYA`;
      });
    });

    submitBtn.addEventListener("click", () => {
      if (this.mrcaRevealed || !this.mrcaTruth) return;
      this.mrcaRevealed = true;
      const guess = Number(slider.value);
      const actual = Math.max(0.5, this.mrcaTruth.mya);
      const logErr = Math.abs(Math.log10(Math.max(1, guess)) - Math.log10(Math.max(1, actual)));
      const pts = Math.max(0, Math.round(1000 * Math.exp(-logErr * 1.9)));
      if (pts >= 450) {
        this.mrcaStreak += 1;
      } else {
        this.mrcaStreak = 0;
      }
      this.mrcaScore += pts + this.mrcaStreak * 50;

      feedbackEl.innerHTML = `
        <strong>Ground Truth MRCA: ${this.mrcaTruth.name} (${actual.toFixed(1)} MYA)</strong><br/>
        Your guess: ${guess.toLocaleString()} MYA · Earned <strong>+${pts} pts</strong>!
        <div style="margin-top:6px;">
          <button type="button" id="mrcaFlyBtn" class="btn-tiny">Inspect MRCA on Tree</button>
        </div>
      `;
      document.getElementById("mrcaFlyBtn")?.addEventListener("click", () => {
        if (this.mrcaTruth) this.onFlyToTaxon(this.mrcaTruth.name);
      });
      submitBtn.classList.add("hidden");
      nextBtn.classList.remove("hidden");
    });

    nextBtn.addEventListener("click", () => {
      this.mrcaRound += 1;
      this.startMrcaRound();
    });

    saveBtn.addEventListener("click", async () => {
      if (this.mrcaScore > 0) {
        await saveChallengeScore(
          "mrca_sniper",
          this.mrcaScore,
          this.mrcaStreak,
          JSON.stringify({ rounds: this.mrcaRound })
        );
        await this.refreshLeaderboard();
      }
      this.mrcaScore = 0;
      this.mrcaStreak = 0;
      this.mrcaRound = 1;
      await this.startMrcaRound();
    });
  }

  private async startDegreesRound(): Promise<void> {
    this.degSolved = false;
    this.degSteps = 0;
    this.bodyEl.innerHTML = `<div class="muted-note">Constructing evolutionary path challenge...</div>`;

    const candidates = await getRandomChallengeTaxa(14);
    if (candidates.length < 2) {
      this.bodyEl.innerHTML = `<div class="muted-note">Need more taxa in active pack.</div>`;
      return;
    }

    const start = candidates[0];
    const target = candidates[candidates.length - 1];
    const targetLineage = await getTaxonLineage(target.id);
    this.degTargetLineageIds = new Set(targetLineage.map((t) => t.id));
    this.degStart = start;
    this.degTarget = target;
    this.degCurrent = start;
    this.degPath = [start];

    await this.renderDegreesStep();
  }

  private async renderDegreesStep(): Promise<void> {
    if (!this.degStart || !this.degTarget || !this.degCurrent) return;

    const lineage = await getTaxonLineage(this.degCurrent.id);
    const parent = lineage.length >= 2 ? lineage[lineage.length - 2] : null;
    const children = await getTaxonChildren(this.degCurrent.id, 6);

    const neighbors: { taxon: TaxonRow; dir: string }[] = [];
    if (parent) neighbors.push({ taxon: parent, dir: "↑ Ancestor" });
    for (const c of children) {
      if (c.id !== this.degCurrent.id) {
        neighbors.push({ taxon: c, dir: "↓ Descendant" });
      }
    }

    // Limit to 6 options, keeping the winning neighbor (either ancestor when not yet on target lineage, or target-lineage child)
    const onTargetLineage = this.degTargetLineageIds.has(this.degCurrent.id);
    const ordered = neighbors.slice(0, 6);

    const targetStatus =
      this.degCurrent.id === this.degTarget.id
        ? `<div class="challenge-feedback"><strong>Goal Reached in ${this.degSteps} hops!</strong> (${this.degStart.scientific_name} → ${this.degTarget.scientific_name})</div>`
        : "";

    this.bodyEl.innerHTML = `
      <div class="challenge-hud">
        <span>Start: <strong>${this.degStart.scientific_name}</strong></span>
        <span>Target: <strong>${this.degTarget.scientific_name}</strong></span>
        <span>Hops: <strong>${this.degSteps}</strong> · Score: <strong>${this.degScore}</strong></span>
      </div>
      <div class="deg-current-box">
        <div>Current Clade: <strong>${this.degCurrent.scientific_name}</strong> (${this.degCurrent.rank})</div>
        <small>${onTargetLineage ? "You are on the direct ancestral spine toward target — descend!" : "Ascend via Ancestors toward the shared MRCA, then descend!"}</small>
      </div>
      ${targetStatus}
      <div class="deg-options">
        ${
          this.degSolved
            ? ""
            : ordered
                .map(
                  (opt, idx) => `
          <button type="button" class="deg-opt-btn" data-opt-idx="${idx}">
            <span class="rank-pill">${opt.dir}</span>
            <strong>${opt.taxon.scientific_name}</strong>
            <small>${opt.taxon.rank}</small>
          </button>`
                )
                .join("")
        }
      </div>
      <div class="challenge-actions">
        <button type="button" id="degNewBtn" class="btn-secondary">New Path Challenge</button>
        <button type="button" id="degFlyCurrentBtn" class="btn-tiny">Inspect Current on Tree</button>
      </div>
    `;

    document.getElementById("degNewBtn")?.addEventListener("click", () => {
      this.startDegreesRound();
    });
    document.getElementById("degFlyCurrentBtn")?.addEventListener("click", () => {
      if (this.degCurrent) {
        this.onFlyToTaxon(this.degCurrent.scientific_name, this.degCurrent.id);
      }
    });

    this.bodyEl.querySelectorAll<HTMLButtonElement>("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.optIdx);
        const picked = ordered[idx]?.taxon;
        if (!picked || !this.degTarget) return;
        this.degSteps += 1;
        this.degCurrent = picked;
        this.degPath.push(picked);
        if (picked.id === this.degTarget.id) {
          this.degSolved = true;
          const pts = Math.max(150, 1200 - this.degSteps * 45);
          this.degScore += pts;
          await saveChallengeScore(
            "six_degrees",
            this.degScore,
            this.degSteps,
            JSON.stringify({
              start: this.degStart?.scientific_name,
              target: this.degTarget.scientific_name,
              hops: this.degSteps,
            })
          );
          await this.refreshLeaderboard();
        }
        await this.renderDegreesStep();
      });
    });
  }
}
