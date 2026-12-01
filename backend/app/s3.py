"""A minimal S3 client for Cloudflare R2: AWS Signature Version 4, standard library only.

boto3 can't be installed here (botocore pins `python-dateutil<3`; the app needs 4), and the
app only needs five calls: presigned PUT and GET URLs, HEAD, ListObjectsV2 and
DeleteObjects. Requests are path-style (`https://<account>.r2.cloudflarestorage.com/<bucket>/<key>`)
in R2's region, `auto`.
"""

import base64
import hashlib
import hmac
import urllib.error
import urllib.request
import xml.etree.ElementTree as ElementTree
from collections.abc import Iterator, Mapping, Sequence
from datetime import UTC, datetime
from urllib.parse import quote, urlsplit
from xml.sax.saxutils import escape

ALGORITHM = "AWS4-HMAC-SHA256"
UNSIGNED = "UNSIGNED-PAYLOAD"
_NS = "{http://s3.amazonaws.com/doc/2006-03-01/}"
TIMEOUT_SECONDS = 15


class S3Error(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"S3 answered {status}: {message}")
        self.status = status


def _encode(value: str, safe: str = "") -> str:
    """RFC 3986 encoding, as SigV4 wants it: only A-Z a-z 0-9 - _ . ~ stay as they are."""
    return quote(value, safe=safe + "-_.~")


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hmac(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode(), hashlib.sha256).digest()


class S3Client:
    def __init__(
        self,
        endpoint: str,
        access_key_id: str,
        secret_access_key: str,
        region: str = "auto",
        service: str = "s3",
    ) -> None:
        self.endpoint = endpoint.rstrip("/")
        self.host = urlsplit(self.endpoint).netloc
        self.access_key_id = access_key_id
        self.secret_access_key = secret_access_key
        self.region = region
        self.service = service

    # ---------- signing

    def _scope(self, day: str) -> str:
        return f"{day}/{self.region}/{self.service}/aws4_request"

    def _signature(self, when: datetime, canonical_request: str) -> str:
        stamp, day = when.strftime("%Y%m%dT%H%M%SZ"), when.strftime("%Y%m%d")
        to_sign = "\n".join(
            [ALGORITHM, stamp, self._scope(day), _sha256(canonical_request.encode())]
        )
        key = _hmac(f"AWS4{self.secret_access_key}".encode(), day)
        for part in (self.region, self.service, "aws4_request"):
            key = _hmac(key, part)
        return hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()

    @staticmethod
    def _canonical(
        method: str,
        path: str,
        query: Mapping[str, str],
        headers: Mapping[str, str],
        payload_hash: str,
    ) -> tuple[str, str]:
        """The canonical request, and its signed header list."""
        names = sorted(headers)
        canonical_query = "&".join(
            f"{_encode(name)}={_encode(value)}" for name, value in sorted(query.items())
        )
        canonical_headers = "".join(f"{name}:{headers[name].strip()}\n" for name in names)
        signed = ";".join(names)
        request = "\n".join(
            [method, path, canonical_query, canonical_headers, signed, payload_hash]
        )
        return request, signed

    def _path(self, bucket: str, key: str = "") -> str:
        """Path-style, unless the endpoint already names the bucket (virtual-host style)."""
        prefix = "" if self.host.startswith(f"{bucket}.") else f"/{_encode(bucket)}"
        return f"{prefix}/{_encode(key, safe='/')}"

    def presign(
        self,
        method: str,
        bucket: str,
        key: str,
        *,
        expires_in: int,
        headers: Mapping[str, str] | None = None,
        params: Mapping[str, str] | None = None,
        now: datetime | None = None,
    ) -> str:
        """A URL anyone can use until it expires. `headers` are signed, so the request must
        send them with exactly these values (Content-Type, Content-Length)."""
        when = now or datetime.now(UTC)
        signed_headers = {"host": self.host, **{k.lower(): v for k, v in (headers or {}).items()}}
        query = {
            **(params or {}),
            "X-Amz-Algorithm": ALGORITHM,
            "X-Amz-Credential": f"{self.access_key_id}/{self._scope(when.strftime('%Y%m%d'))}",
            "X-Amz-Date": when.strftime("%Y%m%dT%H%M%SZ"),
            "X-Amz-Expires": str(expires_in),
            "X-Amz-SignedHeaders": ";".join(sorted(signed_headers)),
        }
        path = self._path(bucket, key)
        canonical, _ = self._canonical(method, path, query, signed_headers, UNSIGNED)
        query["X-Amz-Signature"] = self._signature(when, canonical)
        encoded = "&".join(f"{_encode(name)}={_encode(value)}" for name, value in query.items())
        return f"{urlsplit(self.endpoint).scheme}://{self.host}{path}?{encoded}"

    # ---------- requests

    def _request(
        self,
        method: str,
        bucket: str,
        key: str = "",
        *,
        query: Mapping[str, str] | None = None,
        body: bytes = b"",
        extra_headers: Mapping[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        when = datetime.now(UTC)
        payload_hash = _sha256(body)
        headers = {
            "host": self.host,
            "x-amz-content-sha256": payload_hash,
            "x-amz-date": when.strftime("%Y%m%dT%H%M%SZ"),
            **{name.lower(): value for name, value in (extra_headers or {}).items()},
        }
        path = self._path(bucket, key)
        canonical, signed = self._canonical(method, path, query or {}, headers, payload_hash)
        credential = f"{self.access_key_id}/{self._scope(when.strftime('%Y%m%d'))}"
        headers["authorization"] = (
            f"{ALGORITHM} Credential={credential}, SignedHeaders={signed}, "
            f"Signature={self._signature(when, canonical)}"
        )
        encoded = "&".join(
            f"{_encode(name)}={_encode(value)}" for name, value in sorted((query or {}).items())
        )
        url = f"{self.endpoint}{path}" + (f"?{encoded}" if encoded else "")
        sent = {name: value for name, value in headers.items() if name != "host"}
        request = urllib.request.Request(url, data=body or None, method=method, headers=sent)
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                return response.status, dict(response.headers), response.read()
        except urllib.error.HTTPError as error:
            return error.code, dict(error.headers), error.read()
        except (urllib.error.URLError, TimeoutError) as error:
            raise S3Error(0, f"unreachable: {error}") from error

    def head_size(self, bucket: str, key: str) -> int | None:
        status, headers, _ = self._request("HEAD", bucket, key)
        if status == 404:
            return None
        if status >= 300:
            raise S3Error(status, "HEAD failed")
        lowered = {name.lower(): value for name, value in headers.items()}
        return int(lowered["content-length"])

    def list_keys(self, bucket: str, prefix: str) -> Iterator[str]:
        token: str | None = None
        while True:
            query = {"list-type": "2", "prefix": prefix}
            if token:
                query["continuation-token"] = token
            status, _, body = self._request("GET", bucket, query=query)
            if status >= 300:
                raise S3Error(status, body[:200].decode(errors="replace"))
            root = ElementTree.fromstring(body)
            for item in root.iter(f"{_NS}Contents"):
                yield item.findtext(f"{_NS}Key") or ""
            if root.findtext(f"{_NS}IsTruncated") != "true":
                return
            token = root.findtext(f"{_NS}NextContinuationToken")

    def delete_keys(self, bucket: str, keys: Sequence[str]) -> None:
        """DeleteObjects, up to 1,000 keys a call."""
        for start in range(0, len(keys), 1000):
            objects = "".join(
                f"<Object><Key>{escape(key)}</Key></Object>" for key in keys[start : start + 1000]
            )
            body = f"<Delete><Quiet>true</Quiet>{objects}</Delete>".encode()
            md5 = base64.b64encode(hashlib.md5(body).digest()).decode()  # S3 requires it
            status, _, answer = self._request(
                "POST",
                bucket,
                query={"delete": ""},
                body=body,
                extra_headers={"content-md5": md5, "content-type": "application/xml"},
            )
            if status >= 300 or b"<Error>" in answer:
                raise S3Error(status, answer[:200].decode(errors="replace"))
