import json
import unittest
from unittest.mock import AsyncMock, patch

from backend.catalogue import Catalogue, BrowseError
from backend.video_bridge import Bridge


class CatalogueTests(unittest.IsolatedAsyncioTestCase):
    async def test_saved_credentials(self):
        with patch('backend.video_bridge.catalog', return_value=set()), \
                patch('backend.credentials.read', return_value=('15', 'old')), \
                patch('backend.credentials.write') as write, \
                patch.object(Catalogue, 'authorize', new_callable=AsyncMock) as verify:
            bridge = Bridge()
            self.assertEqual((await bridge.oauth('status'))['id'], '15')
            request = json.dumps(dict(action='save', id='21', secret='dummy-secret'))
            verify.side_effect = BrowseError('invalid')
            self.assertIn('error', await bridge.oauth(request))
            write.assert_not_called()
            self.assertEqual(bridge.catalogue.credentials, ('15', 'old'))
            verify.side_effect = None
            response = await bridge.oauth(request)
            self.assertNotIn('dummy-secret', str(response))
            write.assert_called_once_with(('21', 'dummy-secret'))
            self.assertEqual((await bridge.oauth('status'))['id'], '21')
            await bridge.oauth('{"action":"clear"}')
            write.assert_called_with(None)
            self.assertIsNone(bridge.catalogue.credentials)

    async def test_public(self):
        api = Catalogue()
        api.get = AsyncMock(return_value=dict(id=12, title='Song', artist='Artist',
                          beatmaps=[dict(id=42,total_length=123, difficulty_rating=3.1)]))
        data = await api.request('{"query":"https://osu.ppy.sh/beatmapsets/12#osu/42"}')
        self.assertEqual(api.get.call_args.args[1], '/beatmapsets/12')
        self.assertEqual(data['items'][0]['length'], 123)
        self.assertEqual(data['items'][0]['difficulties'][0]['id'], 42)
        self.assertIn('OAuth', (await api.request('{"query":"Song"}'))['error'])
        self.assertEqual(api.get.await_count, 1)

    async def test_search(self):
        api = Catalogue(('123', 'test-only'))
        page = dict(beatmapsets=[], cursor_string='next')
        api.get = AsyncMock(side_effect=[dict(access_token='fake-token', expires_in=3600), page, page])
        for cursor in ['', 'next']:
            data = await api.request(json.dumps(dict(query='Song', cursor=cursor)))
            self.assertEqual(data, dict(items=[], total=None, cursor='next'))
        auth, first, second = api.get.await_args_list
        self.assertEqual(auth.kwargs['data']['scope'], 'public')
        self.assertEqual(first.args[1], '/api/v2/beatmapsets/search')
        self.assertEqual(second.kwargs['params']['cursor_string'], 'next')
        self.assertEqual(second.kwargs['headers']['Authorization'], 'Bearer fake-token')
