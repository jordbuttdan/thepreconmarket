"""Schedule queue posts in GHL Social Planner (Instagram + Facebook) over the REST API.

    python3 scripts/social/ghl-schedule.py scripts/social/queue/<file>.json [...]          # dry run
    python3 scripts/social/ghl-schedule.py --go scripts/social/queue/<file>.json [...]     # schedule

Skips any post already in scheduled.json or dated in the past. Instagram gets the caption
as written; Facebook gets "link in bio" replaced by the post's "link".

Images are uploaded from public/social/ to the GHL media library, so no site deploy is needed
(the site deploys only on Tuesdays and Sundays). If the post's "link" is a page that is not live
yet, Facebook gets https://thepreconmarket.ca/vip instead. Needs GHL_PRIVATE_TOKEN in .env.
"""
import json, os, subprocess, sys, datetime as dt, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCHED = os.path.join(ROOT, 'scripts/social/scheduled.json')
LOCATION = 'JR8Xm0ztWYtPCzYRGyFt'


def token():
    for line in open(os.path.join(ROOT, '.env')):
        if line.startswith('GHL_PRIVATE_TOKEN='):
            return line.split('=', 1)[1].strip().strip('"')
    sys.exit('GHL_PRIVATE_TOKEN missing from .env')


def call(method, path, tok, body=None):
    req = urllib.request.Request(
        f'https://services.leadconnectorhq.com{path}', method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={'Authorization': f'Bearer {tok}', 'Version': '2021-07-28',
                 'Content-Type': 'application/json', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b'{}')


OUT = os.path.join(ROOT, 'public/social')
FALLBACK_LINK = 'https://thepreconmarket.ca/vip'


def files_for(p):
    n = len(p['slides'])
    stem = f"{p['id']}-v{p['rev']}" if p.get('rev') else p['id']
    return [os.path.join(OUT, f'{stem}-{i}.jpg') for i in range(1, n + 1)]


def http_code(url):
    """Status of a plain GET (curl; some CDNs refuse Python's default HEAD)."""
    return subprocess.run(['curl', '-s', '-o', '/dev/null', '-w', '%{http_code}', '-r', '0-0', '-L', url],
                          capture_output=True, text=True, timeout=60).stdout


def upload(path, tok):
    """Upload one image to the GHL media library and return its public URL."""
    r = subprocess.run(['curl', '-s', '-X', 'POST', 'https://services.leadconnectorhq.com/medias/upload-file',
                        '-H', f'Authorization: Bearer {tok}', '-H', 'Version: 2021-07-28', '-H', 'Accept: application/json',
                        '-F', f'file=@{path}', '--form-string', f'name=precon-social-{os.path.basename(path)}'],
                       capture_output=True, text=True, timeout=120)
    url = json.loads(r.stdout or '{}').get('url')
    if not url:
        sys.exit(f'upload failed for {os.path.basename(path)}: {r.stdout[:300]}')
    code = http_code(url)
    if code not in ('200', '206'):
        sys.exit(f'uploaded image is not public (HTTP {code}): {url}')
    return url


def main(go, paths):
    sched = json.load(open(SCHED))
    done = {x['id'] for x in sched['posts']}
    tok = token() if go else None
    now = dt.datetime.now(dt.timezone.utc)
    for path in paths:
        for p in json.load(open(path)):
            when = dt.datetime.fromisoformat(p['date']).astimezone(dt.timezone.utc)
            if p['id'] in done or when <= now:
                continue
            files = files_for(p)
            missing = [f for f in files if not os.path.exists(f)]
            if missing:
                sys.exit(f'{p["id"]}: render first, missing {", ".join(os.path.basename(f) for f in missing)}')
            iso = when.strftime('%Y-%m-%dT%H:%M:%S.000Z')
            link = p['link'] if http_code(p['link']) in ('200', '206') else FALLBACK_LINK
            if not go:
                print('would schedule', p['id'], iso, len(files), 'images', 'link', link)
                continue
            media = [{'url': upload(f, tok), 'type': 'image/jpeg'} for f in files]
            rec = {'id': p['id']}
            if link != p['link']:
                print(f'{p["id"]}: {p["link"]} is not live yet, Facebook links to {link}')
            for plat in ('instagram', 'facebook'):
                cap = p['caption'] if plat == 'instagram' else p['caption'].replace('link in bio', link)
                body = {'type': 'post', 'status': 'scheduled', 'accountIds': [sched['accounts'][plat]],
                        'userId': sched['userId'], 'scheduleDate': iso, 'media': media, 'summary': cap}
                r = call('POST', f'/social-media-posting/{LOCATION}/posts', tok, body)
                post = (r.get('results') or {}).get('post') or r.get('post') or {}
                rec[plat] = post.get('_id') or post.get('id')
                if not rec[plat]:
                    sys.exit(f'no id returned for {p["id"]} {plat}: {json.dumps(r)[:300]}')
            rec['media'] = [m['url'] for m in media]
            sched['posts'].append(rec)
            json.dump(sched, open(SCHED, 'w'), indent=2)  # save after every post
            print('scheduled', p['id'], iso, rec['instagram'], rec['facebook'])


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--go']
    main('--go' in sys.argv, args)
