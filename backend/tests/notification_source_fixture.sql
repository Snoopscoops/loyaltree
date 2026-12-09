-- Disposable CI database only; run after the existing integration tests.
ALTER TABLE public.businesses ADD COLUMN public_id text;
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.owner_app_devices(id bigint PRIMARY KEY,business_id integer REFERENCES public.businesses(id),role text,platform text,token text,alerts_on boolean,unrelated_private text);
ALTER TABLE public.owner_app_devices ENABLE ROW LEVEL SECURITY;
INSERT INTO public.businesses(id,public_id) VALUES (995001,'fixture-owner'),(995002,'fixture-manager');
INSERT INTO public.owner_app_devices VALUES
(1,995001,'owner','android','fixture-token',true,'private'),
(2,995001,'owner','ios','ios-token',true,'private'),
(3,995001,'owner','android','muted-token',false,'private'),
(4,995002,'manager','android','manager-token',true,'private');
