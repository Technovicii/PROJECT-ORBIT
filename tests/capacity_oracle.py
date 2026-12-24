"""Offline, synthetic-only oracle. Never opens a user library. Standard library only."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import random
import sys
import zipfile
import zlib
import struct

BLOCK = 256 * 1024
MIB = 1024**2
SECTION = "1" * 32
EMPTY_SECTION = "2" * 32


def text_blocks(i, size):
    # Repeating one byte differs by member; the identical names must not alias.
    while size:
        step = min(size, BLOCK)
        yield bytes([65 + i]) * step
        size -= step


def read_blocks(handle):
    while block := handle.read(BLOCK):
        yield block


def png():
    def chunk(kind, payload):
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))
    rand = random.Random(904)
    # Incompressible real PNG (~49 KiB), not a text file with an image extension.
    scanlines = b"".join(b"\0" + rand.randbytes(128 * 3) for _ in range(128))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 128, 128, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(scanlines)) + chunk(b"IEND", b""))


def prepare(root, mib):
    assert mib in (16, 160, 1024)
    size = mib * MIB // 16
    image = png()
    (root / '16.payload').write_bytes(image)
    # 160 MiB is a second corpus deliberately crossing the old *physical* 135 MiB ZIP cap.
    # Other modes keep one binary ZIP with exactly size bytes and the large logical text corpus.
    binary = {15: size} if mib != 160 else {14: 70*MIB, 15: 70*MIB}
    for i, nbytes in binary.items():
        info = zipfile.ZipInfo("bytes.bin", (2020, 1, 2, 3, 4, 6))
        remain = nbytes - (30 + 46 + 22 + 2 * len(info.filename))
        rand = random.Random(690+i)
        noise = root / (str(i)+'.payload')
        with zipfile.ZipFile(noise, 'w', zipfile.ZIP_STORED, allowZip64=False) as archive, archive.open(info, 'w') as f:
            while remain:
                step = min(remain, BLOCK)
                f.write(rand.randbytes(step))
                remain -= step
        assert noise.stat().st_size == nbytes
    remaining = mib*MIB-sum(binary.values())-len(image)
    text_count = 16-len(binary)
    lengths = ([size]*14+[size-len(image)]) if mib != 160 else [
        remaining//text_count + (1 if i < remaining%text_count else 0) for i in range(text_count)]
    lengths += list(binary.values())+[len(image)]
    rows = []
    for i, length in enumerate(lengths):
        codec = 'gzip' if i < text_count else 'raw'
        path = root / (str(i) + '.payload')
        h = hashlib.sha256()
        if codec == 'gzip':
            with gzip.GzipFile(filename=str(path), mode='wb', mtime=0, compresslevel=3) as out:
                for chunk in text_blocks(i, length):
                    h.update(chunk); out.write(chunk)
        else:
            with path.open('rb') as f:
                for chunk in read_blocks(f):
                    h.update(chunk)
        entry = dict(id=format(i+500, '032x'), name=('same.txt' if codec=='gzip' else 'noise.png' if i==16 else 'noise.zip'),
                     displayName=f'离线样本 {i:02d}', size=length, type=('text/plain' if codec=='gzip' else 'image/png' if i==16 else 'application/zip'),
                     importedAt=1700000000000+i, sectionId=[SECTION,'transcripts',None][i%3], tags=['离线样本',str(i)])
        rows.append(dict(entry=entry, sha256=h.hexdigest(), storedSize=path.stat().st_size, codec=codec, path=str(path)))
    assert sum(r['entry']['size'] for r in rows) == mib*MIB
    model = dict(files=rows, sections=[dict(id=SECTION, name='实验分类'),dict(id=EMPTY_SECTION, name='空板块')])
    (root / 'oracle.json').write_text(json.dumps(model, ensure_ascii=False), encoding='utf8')


def same_bytes(actual, row, i):
    if row['codec'] == 'gzip':
        for expected in text_blocks(i,row['entry']['size']):
            assert actual.read(len(expected)) == expected, ('different text', i)
    else:
        with open(row['path'],'rb') as src:
            for expected in read_blocks(src):
                assert actual.read(len(expected)) == expected, ('different binary', i)
    assert actual.read(1) == b'', ('extra byte', i)


def inspect(root, path):
    model = json.loads((root/'oracle.json').read_text('utf8'))
    counts = {'deflate':0,'store':0}
    with zipfile.ZipFile(path) as archive:
        m = json.loads(archive.read('manifest.json'))
        assert m['formatVersion'] == 2, m['formatVersion']
        assert sorted(m['sections'],key=lambda x:x['id']) == model['sections']
        files = sorted(m['files'],key=lambda x:x['id'])
        assert len(archive.infolist()) == len(files)+1 == len(model['files'])+1
        for i,(actual,row) in enumerate(zip(files,model['files'],strict=True)):
            entry = row['entry']
            name = 'files/'+entry['id']
            assert actual == dict(**entry,path=name,sha256=row['sha256'])
            member = archive.getinfo(name)
            assert member.file_size == entry['size']
            assert member.compress_type == (zipfile.ZIP_DEFLATED if row['codec']=='gzip' else zipfile.ZIP_STORED), (i,member.compress_type)
            counts['deflate' if member.compress_type == zipfile.ZIP_DEFLATED else 'store'] += 1
            with archive.open(name) as f:
                same_bytes(f,row,i)
    print(json.dumps(dict(**counts,archiveBytes=os.path.getsize(path))))


if __name__ == '__main__':
    action, root, *args = sys.argv[1:]
    root = Path(root)
    if action == 'prepare': prepare(root, int(args[0]))
    elif action == 'inspect': inspect(root, args[0])
    elif action == 'download':
        i = int(args[0])
        data = json.loads((root/'oracle.json').read_text('utf8'))
        with open(args[1],'rb') as f: same_bytes(f,data['files'][i],i)
    else: raise ValueError(action)
