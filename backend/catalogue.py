"""Public beatmap metadata and server-side OAuth tokens."""
import asyncio
import json
import re
import time

import aiohttp

SITE = 'https://osu.ppy.sh'


def card(item):
    maps = item.get('beatmaps') or []
    stars = [m['difficulty_rating'] for m in maps if m.get('difficulty_rating') is not None]
    return dict(id=int(item['id']), title=item['title'], titleUnicode=item.get('title_unicode'),
                artist=item['artist'], artistUnicode=item.get('artist_unicode'), creator=item.get('creator'),
                status=item.get('status'), bpm=item.get('bpm'), count=len(maps),
                difficulties=[{k: m.get(k) for k in ('id','version','mode','difficulty_rating',
                              'ar','cs','accuracy','drain','total_length')} for m in maps],
                length=max((m.get('total_length') or 0 for m in maps), default=0),
                stars=[min(stars), max(stars)] if stars else [])


class BrowseError(Exception):
    pass


class Catalogue:
    def __init__(self, credentials=None):
        self.credentials = credentials
        self.token = None
        self.expiry = 0

    async def get(self, client, path, **options):
        async with client.request('POST' if 'data' in options else 'GET', SITE + path,
                                  allow_redirects=False, **options) as response:
            if response.status in (400, 401, 403):
                self.expiry = 0
                raise BrowseError('官网拒绝请求，请检查 OAuth 凭据或改用官网搜索')
            if response.status == 404:
                raise BrowseError('未找到谱面集，请确认输入的是谱面集 ID')
            if response.status == 429:
                raise BrowseError('访问过于频繁，请稍后重试')
            if response.status != 200:
                raise BrowseError(f'官网暂时不可用（HTTP {response.status}）')
            if response.content_type == 'text/html':
                match = re.search(r'<script id="json-beatmapset"[^>]*>(.*?)</script>',
                                  await response.text(), re.S)
                if not match:
                    raise BrowseError('无法读取谱面详情，请在官网查看')
                return json.loads(match[1])
            return await response.json()

    async def authorize(self, client):
        app_id, secret = self.credentials
        token = await self.get(client, '/oauth/token', data={
            'client_id': app_id, 'client_secret': secret,
            'grant_type': 'client_credentials', 'scope': 'public'})
        self.token = token['access_token']
        self.expiry = time.monotonic() + int(token['expires_in']) - 60
        if not self.token:
            raise BrowseError('未取得授权')

    async def search(self, client, query, cursor):
        match = re.fullmatch(r'(?:https://osu\.ppy\.sh/(?:beatmapsets|s)/)?([1-9]\d{0,9})(?:[/?#].*)?', query, re.I)
        if match:
            item = await self.get(client, '/beatmapsets/' + match[1])
            return dict(items=[card(item)], total=1)
        if not self.credentials:
            if query:
                raise BrowseError('请先在「官网连接」中保存 OAuth 凭据，或点击「官网搜索」。')
            data = await self.get(client, '/beatmapsets/search')
        else:
            if self.expiry <= time.monotonic():
                await self.authorize(client)
            params = {'q': query, 's': 'any' if query else 'ranked'}
            if cursor:
                params['cursor_string'] = cursor
            data = await self.get(client, '/api/v2/beatmapsets/search', params=params,
                                  headers={'Authorization': 'Bearer ' + self.token})
        return dict(items=[card(s) for s in data['beatmapsets']], total=data.get('total'),
                    cursor=data.get('cursor_string') if self.credentials else None)

    async def request(self, raw):
        try:
            args = json.loads(raw)
            query = args['query'].strip()[:200]
            cursor = str(args.get('cursor') or '')[:2048]
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15),
                    headers={'Accept': 'application/json', 'User-Agent': 'osu-player/1.0'}) as client:
                return await self.search(client, query, cursor)
        except BrowseError as exc:
            return dict(error=str(exc))
        except (aiohttp.ClientError, asyncio.TimeoutError):
            return dict(error='连接 osu! 官网失败，请检查网络后重试')
        except (ValueError, AttributeError, KeyError, TypeError):
            return dict(error='无法解析官网返回的谱面信息')
