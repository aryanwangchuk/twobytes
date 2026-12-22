# twobytes

**Fix a video that will not open on a Mac or iPhone, plays sideways or looks stretched.** No re-encoding, no loss of quality, nothing uploaded.

### [Open it in your browser](https://aryanwangchuk.github.io/twobytes/)

![A video that will not open on a Mac, with a button to save the fixed copy](docs/twobytes.png)

An HEVC (H.265) video plays in VLC and on Windows, and a Mac refuses it. Often the picture is fine and only its label is wrong: the file calls it `hev1`, and Apple's software opens it only as `hvc1`. twobytes changes those two bytes.

- **Will not open on Apple devices:** changes `hev1` to `hvc1`, and `dvhe` to `dvh1` for Dolby Vision. If the decoder's settings are missing from the header as well, it copies them there from the picture.
- **Plays sideways or upside down:** turns it by changing the header.
- **Looks stretched or squashed:** sets the shape to 16:9, 4:3, 2.39:1 or any other.
- **Any size.** Only the header is read, so a 6 GB file takes no longer than a small one.
- **The picture and sound are not touched.** They are byte for byte the same afterwards.
- **It says when it cannot help.** An AV1 or VP9 file, a recording that stopped early or a copy-protected film gets a plain reason, not a broken copy.

## Command line

```bash
npx github:aryanwangchuk/twobytes clip.mp4
```

```
  clip.mp4  HEVC (hev1), 1280×720, looks 16:9
  Will not open on a Mac, iPhone or iPad. The picture is HEVC, which Apple devices play, but it is labelled hev1. They only open it under the name hvc1.
  Fixed. Changed 2 of 354,518 bytes. Saved clip-fixed.mp4
```

Give it a whole folder with `*.mp4`. `--turn 90` turns the picture clockwise, `--shape 16:9` sets the shape, `--web` moves the index to the front, `--check` only reports, `--out <folder>` puts the copies elsewhere, and `--in-place` changes the original. It needs Node 20 and installs nothing else.

As a library: `import { inspect, fix } from 'twobytes'`. It works in Node and in the browser.

## Starting sooner on web pages

Cameras and many exporters write the index at the end of the file, because they only know it once they finish. On a web page that can delay the first frame. `--web`, or the switch on the page, moves it to the front.

With FFmpeg, the label fix is `ffmpeg -i in.mp4 -c copy -tag:v hvc1 out.mp4`.

## Tested

- Seven HEVC files, five of them from Chromium's public test videos, went from refused to playing in AVFoundation, the software QuickTime and Safari are built on.
- FFmpeg found the picture and sound identical before and after in 38 fixes, turns and reshapes.
- A 90° turn gives the same picture, pixel for pixel, as FFmpeg turning the pixels.
- 17 videos had their index moved to the front. FFmpeg found every frame of picture and sound identical.
- Two real Dolby Vision files work. One was labelled `hev1`: macOS refused it before the fix and plays it after.
- 1,600 damaged files neither crash it nor hang it.
- In Safari on an iPhone (iOS 18.6, simulated), four HEVC files that were refused all play after the fix.

## Limits

- MP4, MOV and M4V only. MKV, WebM and AVI store this differently.
- A few players and editing programs ignore the turn or the shape in the header. For those, the video has to be converted.
- A file stored in pieces for streaming can have its label and turn fixed. Its shape can only be changed if the header already states one.
- It cannot repair damaged picture data.

## See also

[recue](https://github.com/aryanwangchuk/recue) moves subtitles to a new cut, [cutdiff](https://github.com/aryanwangchuk/cutdiff) compares two cuts, [scriptdiff](https://github.com/aryanwangchuk/scriptdiff) compares two drafts of a script, [music-cue-sheet](https://github.com/aryanwangchuk/music-cue-sheet) lists the music in an edit, and [vidhouse](https://github.com/aryanwangchuk/vidhouse) checks how video plays on a web page.

MIT licence.
