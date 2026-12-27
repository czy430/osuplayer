"""Per-user OAuth application credentials in Windows Credential Manager."""
import re

try:
    import win32cred
    from pywintypes import error as CredentialError
except ImportError:
    win32cred = None
    CredentialError = OSError

TARGET = 'osu-player/ppy.sh/oauth'


def read():
    if win32cred is None:
        raise OSError('pywin32 unavailable')
    try:
        record = win32cred.CredRead(TARGET, win32cred.CRED_TYPE_GENERIC)
    except CredentialError as exc:
        if exc.winerror == 1168:
            return None
        raise OSError('cannot read credentials') from exc
    return record['UserName'], record['CredentialBlob'].decode('utf-16-le')


def write(pair):
    if win32cred is None:
        raise OSError('pywin32 unavailable')
    try:
        if pair is None:
            win32cred.CredDelete(TARGET, win32cred.CRED_TYPE_GENERIC)
        else:
            app_id, secret = pair
            win32cred.CredWrite(dict(TargetName=TARGET, UserName=app_id,
                                     Type=win32cred.CRED_TYPE_GENERIC,
                                     Persist=win32cred.CRED_PERSIST_LOCAL_MACHINE,
                                     CredentialBlob=secret))
    except CredentialError as exc:
        if pair is not None or exc.winerror != 1168:
            raise OSError('cannot update credentials') from exc


def parse(args):
    if args == {'action': 'clear'}:
        return None
    app_id = args['id'].strip()
    secret = args['secret'].strip()
    if (args.get('action') != 'save' or not re.fullmatch('[0-9]{1,16}', app_id)
            or not re.fullmatch('[!-~]{1,512}', secret)):
        raise ValueError
    return app_id, secret
