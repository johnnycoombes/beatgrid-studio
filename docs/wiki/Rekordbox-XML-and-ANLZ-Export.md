# Rekordbox XML & ANLZ Export

Beatgrid Studio exports either the **active track** or **all analyzed tracks in a batch** to four formats.

![Beatgrid Studio Export Modal](https://raw.githubusercontent.com/johnnycoombes/beatgrid-studio/initial-release/docs/screenshots/export-modal.png)

## 1. Rekordbox XML (`DJ_PLAYLISTS`)

Generates a standard `DJ_PLAYLISTS` XML file ready for direct Rekordbox import.

- **Windows Path Encoding**: Converts `C:\Users\DJ\Music\Track 1.mp3` into Rekordbox's exact URI format `file://localhost/C:/Users/DJ/Music/Track%201.mp3` (keeping the drive colon unescaped).
- **Per-Bar Downbeat Warp Markers**: Emits one `<TEMPO>` element per bar, always anchored to Beat 1 (`Battito="1"`):

```xml
<TRACK TrackID="1" Name="Giv Me Luv" AverageBpm="128.02" Location="file://localhost/C:/Users/Johnny/Music/Giv%20Me%20Luv.flac">
  <TEMPO Inizio="0.048" Bpm="127.95" Metro="4/4" Battito="1" />
  <TEMPO Inizio="1.924" Bpm="128.08" Metro="4/4" Battito="1" />
  <TEMPO Inizio="3.798" Bpm="127.91" Metro="4/4" Battito="1" />
</TRACK>
```

### Importing Into Rekordbox
1. Open **Rekordbox → Preferences → View → Layout** and enable **rekordbox xml**.
2. Go to **Preferences → Advanced → Database → rekordbox xml** and select your exported `.xml` file.
3. In the left sidebar, open **rekordbox xml → Playlists → Beatgrid Studio Export**.
4. Right-click the track(s) and select **Import To Collection**.

## 2. Rekordbox ANLZ Binary (`ANLZ0000.DAT` + `ANLZ0000.EXT`)

Writes Pioneer/rekordbox big-endian `PMAI` binary analysis files verified against `rekordbox-beatgrid-reconstruction/tests/verify_exact.py`:

| File | Tag | Header Size | Record Layout |
|---|---|---|---|
| `ANLZ0000.DAT` | `PQTZ` | 24 bytes (`count` at offset `20..24`) | 8 bytes per beat (`>HHI`): `bar (1..4)`, `bpm * 100`, `time_ms` (`us // 1000`) |
| `ANLZ0000.EXT` | `PQT2` | 56 bytes (`count` at offset `40..44`) | 2 bytes per beat (`>H`): sub-millisecond microsecond fraction (`us % 1000`) |

When exporting a batch to ANLZ, Beatgrid Studio creates one subfolder per track containing `ANLZ0000.DAT` and `ANLZ0000.EXT`.

## 3. JSON Beatgrid (`.json`)

Emits `schema: "beatgrid-studio/1.1"` with track metadata, raw `detected_beats`, full sample-lattice `grid.beats`, and normalized per-bar `grid.warp_markers`.

## 4. CSV Spreadsheet (`.csv`)

Columns:
```text
index,bar_number,beat_in_bar,is_warp_marker,time_sec,time_ms,time_us,bpm
```
Every row with `beat_in_bar == 1` has `is_warp_marker == 1`.
