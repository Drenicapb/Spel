#!/usr/bin/env python3
"""Mëso Shqip – appens egen röst.

Läser alla albanska fraser i shqip/data.js och läser in dem som mp3-filer i shqip/audio/
med Metas öppna albanska talmodell MMS-TTS (facebook/mms-tts-sqi).
Körs automatiskt av GitHub Actions (.github/workflows/shqip-voice.yml) när data.js ändras.
Bara nya/ändrade fraser läses in; filer som inte längre används tas bort.
"""
import hashlib, json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                 # shqip/
OUT = os.path.join(ROOT, "audio")
MODEL = "facebook/mms-tts-sqi"
VOICE_ID = "mms-sqi-v1"                      # ändra för att läsa in allt på nytt
SPEAKING_RATE = 0.9                          # lite långsammare än normalt, för inlärning
SR_OUT = 24000

JS = ("eval(require('fs').readFileSync('data.js','utf8')+';global.D=DATA');"
      "console.log(JSON.stringify([...new Set(D.flatMap(c=>c.items.map(i=>i[0])))]))")


def clean(t: str) -> str:
    """Text som modellen ska läsa: utan '…', snedstreck blir paus, parenteser bort."""
    t = t.replace("…", " ").replace("/", ",")
    t = re.sub(r"[()\[\]]", " ", t)
    t = t.replace("’", "'")
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"\s+([,?!.])", r"\1", t)
    return t.strip(" ,").lower()


def main():
    phrases = json.loads(subprocess.check_output(["node", "-e", JS], cwd=ROOT))
    os.makedirs(OUT, exist_ok=True)
    idx_path = os.path.join(OUT, "index.json")
    old = {}
    if os.path.exists(idx_path):
        old = json.load(open(idx_path, encoding="utf-8")).get("files", {})

    want = {}
    for p in phrases:
        c = clean(p)
        if c:
            want[p] = (c, hashlib.sha1(f"{VOICE_ID}|{c}".encode()).hexdigest()[:12] + ".mp3")
    todo = {p: v for p, v in want.items() if not os.path.exists(os.path.join(OUT, v[1]))}
    print(f"{len(phrases)} fraser, {len(todo)} att läsa in")

    if todo:
        import numpy as np, torch
        from transformers import VitsModel, AutoTokenizer
        tok = AutoTokenizer.from_pretrained(MODEL)
        model = VitsModel.from_pretrained(MODEL).eval()
        model.speaking_rate = SPEAKING_RATE
        sr = model.config.sampling_rate
        vocab = set(tok.get_vocab())
        missing = sorted({ch for c, _ in todo.values() for ch in c if ch not in vocab and ch != " "})
        print("Tecken som modellen saknar:", "".join(missing) or "inga")
        t0 = time.time()
        for n, (p, (c, fn)) in enumerate(todo.items(), 1):
            torch.manual_seed(1)
            ids = tok(c, return_tensors="pt")
            if ids["input_ids"].shape[1] == 0:
                print("  hoppar över (tom):", p); continue
            with torch.no_grad():
                wav = model(**ids).waveform[0].numpy().astype("float32")
            peak = float(np.abs(wav).max()) or 1.0
            wav = wav / peak * 0.9
            pad = np.zeros(int(sr * 0.12), dtype="float32")
            wav = np.concatenate([pad, wav, pad])
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", "1",
                            "-i", "pipe:", "-ar", str(SR_OUT), "-codec:a", "libmp3lame", "-b:a", "48k",
                            os.path.join(OUT, fn)], input=wav.tobytes(), check=True)
            if n % 50 == 0 or n == len(todo):
                print(f"  {n}/{len(todo)}  ({time.time()-t0:.0f} s)  senast: {p!r} – {len(wav)/sr:.1f} s")

    files = {p: fn for p, (c, fn) in want.items() if os.path.exists(os.path.join(OUT, fn))}
    for f in os.listdir(OUT):
        if f.endswith(".mp3") and f not in set(files.values()):
            os.remove(os.path.join(OUT, f))
    json.dump({"voice": VOICE_ID, "model": MODEL, "files": files},
              open(idx_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    size = sum(os.path.getsize(os.path.join(OUT, f)) for f in files.values())
    print(f"Klar: {len(files)} ljudfiler, {size/1e6:.1f} MB")
    if len(files) < len(want):
        sys.exit(f"{len(want)-len(files)} fraser saknar ljud")


if __name__ == "__main__":
    main()
